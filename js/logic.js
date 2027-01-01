// Dues rules. No screen code in here, so it can be tested alone (tests/logic.test.js).
// Dates are "YYYY-MM-DD" strings. Weeks start on Monday. "Today" is server time (UTC).
(function (root) {
  "use strict";
  const DAY = 86400000;
  const toMs = (d) => Date.parse(d + "T00:00:00Z");
  const fromMs = (ms) => new Date(ms).toISOString().slice(0, 10);
  const addDays = (d, n) => fromMs(toMs(d) + n * DAY);
  const today = () => new Date().toISOString().slice(0, 10);
  const monday = (d) => addDays(d, -((new Date(toMs(d)).getUTCDay() + 6) % 7));
  const sunday = (week) => addDays(week, 6);

  function policyFor(policies, week) {
    const sorted = [...policies].sort((a, b) => a.effective_week.localeCompare(b.effective_week));
    let found = sorted[0];
    for (const p of sorted) if (p.effective_week <= week) found = p;
    return found;
  }

  // A missed payment grows at the start of each of the next two weeks, then stops:
  // 10,000 -> +50% = 15,000 -> +100% = 30,000. The new week itself is always the standard amount.
  const grow = (policy, amount, step) =>
    Math.round(amount * (100 + (step === 0 ? policy.second_pct : policy.third_pct)) / 100);

  // A waiver covers every week it touches.
  const waiverFor = (waivers, week) =>
    waivers.find((w) => w.start_date <= sunday(week) && w.end_date >= week) || null;

  // What one week's dues have become by `thisWeek`. Only the unpaid part grows, and only if the
  // week was marked as not paid. Weeks under a waiver, or while exempt, do not count towards the growth.
  function balance(policy, week, thisWeek, payments, missed, frozen) {
    const list = [...payments].sort((a, b) => a.paid_on.localeCompare(b.paid_on));
    let left = policy.weekly_amount, added = 0, i = 0;
    const steps = [];
    const takeUntil = (d) => { while (i < list.length && (!d || list[i].paid_on < d)) left = Math.max(0, left - list[i++].amount); };
    if (missed) {
      for (let w = addDays(week, 7); w <= thisWeek && steps.length < 2; w = addDays(w, 7)) {
        takeUntil(w);
        if (!left) break;
        if (frozen(w)) continue;
        const next = grow(policy, left, steps.length);
        steps.push(steps.length === 0 ? policy.second_pct : policy.third_pct);
        added += next - left; left = next;
      }
    }
    takeUntil(null);
    return { left, added, steps };
  }

  // Whether a member is of high enough rank to pay that week. No entry means they pay.
  const paysIn = (member, week) => {
    let pays = true, latest = "";
    for (const c of member.pays_history || []) if (c.week <= week && c.week >= latest) { latest = c.week; pays = !!c.pays; }
    return pays;
  };
  // The history after changing it from `week` onward (null = from the very start).
  function setPays(history, pays, week) {
    const from = week || "2000-01-03", kept = (history || []).filter((c) => c.week < from);
    return paysIn({ pays_history: kept }, from) === pays ? kept : [...kept, { week: from, pays }];
  }

  // Walks a member's weeks in order.
  // status: paid | late (settled after the week ended) | exempt | waived | missed | unmarked | open | upcoming
  function memberWeeks(member, data, now, extraWeeks) {
    const mine = (list) => list.filter((x) => x.member_id === member.id);
    const payments = mine(data.payments).filter((p) => !p.voided_at);
    const records = new Map(mine(data.records).map((r) => [r.week_start, r]));
    const waivers = mine(data.waivers);
    const resolved = new Map(mine(data.resolutions).map((r) => [r.week_start, r]));
    const thisWeek = monday(now);
    const first = monday(member.dues_from);
    let last = addDays(thisWeek, 7 * (extraWeeks === undefined ? 1 : extraWeeks));
    for (const p of payments) if (p.week_start > last) last = p.week_start;
    if (member.dues_to && monday(member.dues_to) < last) last = monday(member.dues_to);

    const weeks = [];
    let streak = 0, discipline = false;
    for (let week = first; week <= last; week = addDays(week, 7)) {
      if (resolved.has(week)) { streak = 0; discipline = false; }
      const policy = policyFor(data.policies, week), base = policy.weekly_amount;
      const list = payments.filter((p) => p.week_start === week);
      const sum = (l) => l.reduce((t, p) => t + p.amount, 0);
      const inTime = sum(list.filter((p) => p.paid_on <= sunday(week))) >= base;
      const record = records.get(week) || null;
      const missed = !!record && record.missed && !inTime;
      const waiver = waiverFor(waivers, week);
      const b = balance(policy, week, thisWeek, list, missed, (w) => !!waiverFor(waivers, w) || !paysIn(member, w));
      let status;
      if (inTime) { status = "paid"; streak = 0; }
      else if (!paysIn(member, week)) { status = "exempt"; streak = 0; }   // too low in rank to pay
      else if (waiver) { status = "waived"; streak = 0; discipline = false; }   // wipes the count of misses
      else if (missed) {
        streak += 1;
        if (streak >= policy.discipline_after) discipline = true;   // stays until a Boyar clears it
        status = b.left ? "missed" : "late";
      }
      else if (!b.left) { status = "late"; streak = 0; }
      else if (week > thisWeek) status = "upcoming";
      else if (week === thisWeek) status = "open";
      else status = "unmarked";
      const nothing = status === "waived" || status === "exempt";
      weeks.push({
        week, policy, base, steps: nothing ? [] : b.steps, due: nothing ? 0 : base + b.added,
        paid: sum(list), remaining: nothing ? 0 : b.left, payments: list, record, waiver, status,
        streak, discipline, resolution: resolved.get(week) || null
      });
    }
    return weeks;
  }

  function summary(weeks, now) {
    const thisWeek = monday(now);
    const past = weeks.filter((w) => w.week < thisWeek);
    const upToNow = weeks.filter((w) => w.week <= thisWeek);
    const latest = upToNow[upToNow.length - 1];
    const add = (l) => l.reduce((t, w) => t + w.remaining, 0);
    return {
      current: weeks.find((w) => w.week === thisWeek) || null,
      backDues: add(past),
      total: add(upToNow),
      owed: upToNow.filter((w) => w.remaining),
      unmarked: past.filter((w) => w.status === "unmarked"),
      streak: latest ? latest.streak : 0,
      // Looks at next week too, so clearing it "from next week" takes effect on screen at once.
      discipline: !!latest && latest.discipline &&
        !weeks.some((w) => w.week === addDays(thisWeek, 7) && w.resolution)
    };
  }

  // One amount spread over the weeks owed, oldest first.
  function split(owed, amount) {
    const parts = [];
    for (const w of owed) {
      const take = Math.min(amount, w.remaining);
      if (take > 0) { parts.push({ week: w.week, amount: take }); amount -= take; }
    }
    if (amount > 0 && parts.length) parts[parts.length - 1].amount += amount;
    return parts;
  }

  // What happens if `week` is marked as not paid: this debt and the total, from the next Monday
  // (or right now, when the week is already over).
  function ifMissed(member, data, now, week) {
    const records = data.records.filter((r) => !(r.member_id === member.id && r.week_start === week));
    records.push({ member_id: member.id, week_start: week, missed: true });
    const next = addDays(week, 7), from = now > next ? now : next;
    const weeks = memberWeeks(member, { ...data, records }, from);
    const here = weeks.find((w) => w.week === week);
    return { from, streak: here.streak, discipline: here.discipline, debt: here.remaining, total: summary(weeks, from).total };
  }

  const api = { today, monday, sunday, addDays, policyFor, grow, waiverFor, paysIn, setPays, memberWeeks, summary, split, ifMissed };
  root.Dues = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
