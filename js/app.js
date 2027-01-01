// Screens and forms.
(function () {
  "use strict";
  let names = { app_name: "Obshchak", faction: "Bay City Brigade" };
  const D = window.Dues, Store = window.Store;
  const app = document.getElementById("app");

  // ---------- Small helpers ----------
  // html`` escapes every inserted value unless it is itself html``. Never build markup any other way.
  class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const out = (v) => v === null || v === undefined || v === false || v === true ? "" : Array.isArray(v) ? v.map(out).join("") : v instanceof Safe ? v.s : esc(v);
  const html = (parts, ...vals) => new Safe(parts.reduce((s, p, i) => s + p + (i < vals.length ? out(vals[i]) : ""), ""));

  const money = (n) => "$" + Number(n).toLocaleString("en-US");
  const plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
  const fmt = (d, o) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(d + "T00:00:00Z"));
  const day = (d) => fmt(d, { day: "numeric", month: "short" });
  const dayLong = (d) => fmt(d, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const dayYear = (d) => fmt(d, { day: "numeric", month: "short", year: "numeric" });
  const weekName = (w) => day(w) + " to " + day(D.sunday(w));
  const utc = (e) => new Date(e.created_at).toISOString();
  const isDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s || "") && !isNaN(Date.parse(s));
  const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
  const byNick = (a, b) => a.nickname.localeCompare(b.nickname);

  // ---------- State ----------
  let me = null, data = null, view = null, targets = null, raw = "", search = "", showLeft = false, logMember = "", logWho = "", roster = "";
  const boyar = () => me && me.role === "boyar";
  const shooter = () => me && (me.role === "shooter" || (!!me.shooter && ["collector", "boyar"].includes(me.role)));
  const who = (id) => { const p = data.profiles.find((x) => x.id === id); return p ? p.display_name : "a removed account"; };

  // Work out every member's weeks once per load.
  function compute() {
    const now = D.today();
    view = { now, week: D.monday(now), members: new Map() };
    for (const m of [...data.members].sort(byNick)) {
      const weeks = D.memberWeeks(m, data, now);
      view.members.set(m.id, { ...m, weeks, sum: D.summary(weeks, now), left: !!m.dues_to && m.dues_to < now,
        green: data.green.find((g) => g.member_id === m.id) || null, photo_at: (data.photos.find((p) => p.member_id === m.id) || {}).updated_at || null,
        pays: D.paysIn(m, view.week), paysNext: D.paysIn(m, D.addDays(view.week, 7)) });
    }
  }
  const members = () => [...view.members.values()];

  async function refresh(force) {
    if (me.role === "shooter") {
      const list = await Store.targets(), text = JSON.stringify(list);
      if (force || text !== raw) { raw = text; targets = list; render(); }
      return;
    }
    const [fresh, list] = await Promise.all([Store.load(), shooter() ? Store.targets() : []]);
    const text = JSON.stringify([fresh, list]);
    if (!force && text === raw && view && view.now === D.today()) return;
    raw = text; data = fresh; targets = list; compute(); render();
  }

  // ---------- Messages ----------
  function toast(text, bad) {
    const box = document.getElementById("toast");
    box.textContent = text; box.className = bad ? "show bad" : "show";
    clearTimeout(toast.t); toast.t = setTimeout(() => { box.className = ""; }, bad ? 7000 : 3500);
  }
  function explain(e) {
    if (e && e.code === "42501") sync();   // access may just have been taken away
    if (e && e.code === "23505") return "That nickname is already in the member list. Use a different one.";
    if (e && ["PGRST205", "PGRST202", "PGRST204", "42P01", "42703"].includes(e.code)) return "The database is older than the app. Run supabase/update.sql in the Supabase SQL Editor.";
    if (e && e.code === "42501") return "Your account is not allowed to do that. Ask a Boyar.";
    const text = (e && e.message) || "Something went wrong.";
    if (/failed to fetch|networkerror|load failed/i.test(text)) return "Can't reach the database. Check your connection. If it keeps happening, the Supabase project may be paused.";
    if (/already registered/i.test(text)) return "There is already an account with that email.";
    if (/rate limit/i.test(text)) return "Supabase is limiting new accounts right now. Wait a while and try again.";
    if (/invalid login/i.test(text)) return "Wrong email or password.";
    return text;
  }

  // ---------- Dialog with a form ----------
  function openForm({ title, body, action, danger, onOpen, onSave, done }) {
    const box = document.createElement("dialog");
    box.setAttribute("aria-labelledby", "dlg-title");
    box.innerHTML = html`<form method="dialog" novalidate>
      <h2 id="dlg-title">${title}</h2>${body}
      <p class="form-error" role="alert" hidden></p>
      <div class="form-actions"><button type="button" class="btn" data-close>Cancel</button>
      <button type="submit" class="btn ${danger ? "danger" : "primary"}">${action}</button></div></form>`.s;
    document.body.append(box);
    const form = box.querySelector("form"), error = box.querySelector(".form-error");
    const values = () => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]));
    box.querySelector("[data-close]").onclick = () => box.close();
    box.addEventListener("close", () => box.remove());
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      error.hidden = true;
      const invalid = form.querySelector(":invalid:not(fieldset)");
      if (invalid) {
        const label = invalid.closest("label");
        error.textContent = (label ? label.querySelector("span").textContent + ": " : "") + invalid.validationMessage;
        error.hidden = false; invalid.focus(); return;
      }
      const button = form.querySelector("[type=submit]");
      button.disabled = true;
      try {
        await onSave(values(), form);
        box.close();
        if (done) toast(typeof done === "function" ? done() : done);
        await refresh(true);
      } catch (e) {
        if (box.open) { error.textContent = explain(e); error.hidden = false; } else toast(explain(e), true);
      } finally { button.disabled = false; }
    };
    box.showModal();
    if (onOpen) onOpen(form, values);
    return box;
  }
  const field = (label, control, hint) => html`<label class="field"><span>${label}</span>${control}${hint && html`<small>${hint}</small>`}</label>`;
  const dateInput = (name, value, extra) => html`<input type="date" name="${name}" value="${value || ""}" ${extra || ""}>`;

  // ---------- Forms ----------
  const STATUS = { paid: "Paid", late: "Paid late", waived: "Waived", exempt: "Exempt", missed: "Not paid", unmarked: "Not marked", open: "To collect", upcoming: "Upcoming" };

  function why(w) {
    if (w.status === "waived") return "Waived" + (w.waiver.reason ? ": " + w.waiver.reason : "");
    if (w.status === "exempt") return "Exempt from dues";
    if (!w.steps.length) return "Standard amount";
    return money(w.base) + " missed, increased by " + w.steps.map((p) => p + "%").join(", then ");
  }

  function paymentForm(memberId, week) {
    const active = members().filter((m) => (!m.left && (m.pays || m.paysNext)) || m.sum.total);
    const start = memberId && view.members.get(memberId);
    let weekTouched = !!week, amountTouched = false, picked = null, weeks = [], owed = [];
    const parts = (el) => el.week.value === "all" ? D.split(owed, Number(el.amount.value)) : [{ week: el.week.value, amount: Number(el.amount.value) }];
    openForm({
      title: "Submit payment", action: "Submit payment",
      body: html`
        ${field("Member nickname", html`<input name="nick" list="nicks" required autocomplete="off" value="${start ? start.nickname : ""}">
          <datalist id="nicks">${active.map((m) => html`<option value="${m.nickname}">${m.full_name}</option>`)}</datalist>`)}
        <div class="who" aria-live="polite"></div>
        <div class="two">${field("Date paid", dateInput("paid_on", view.now, html`required max="${view.now}"`))}
        ${field("Pays for", html`<select name="week" required></select>`)}</div>
        ${field("Amount paid ($)", html`<input name="amount" type="number" inputmode="numeric" min="1" max="1000000000" step="1" required>`)}
        <div class="amount-note" aria-live="polite"></div>
        ${field("Notes", html`<textarea name="notes" rows="2" maxlength="2000"></textarea>`)}`,
      onOpen(form) {
        const el = form.elements, note = form.querySelector(".amount-note"), card = form.querySelector(".who");
        function amount() {
          const all = el.week.value === "all", w = weeks.find((x) => x.week === el.week.value);
          if (!all && !w) { note.textContent = ""; return; }
          const due = all ? sum(owed, (x) => x.remaining) : w.remaining;
          if (!amountTouched) el.amount.value = due || "";
          const n = Number(el.amount.value), left = due - n;
          const tail = !due || !n || !left ? "" : left > 0 ? " " + money(left) + " will still be owed." : " This is " + money(-left) + " too much.";
          if (!all) {
            note.textContent = w.status === "waived" ? "This week is waived. Nothing is due."
              : w.status === "exempt" ? "Exempt from dues that week. Nothing is due."
              : !w.remaining ? "This week is already settled."
              : money(due) + " due. " + why(w) + "." + (w.paid ? " " + money(w.paid) + " already paid." : "") + tail;
            return;
          }
          const got = new Map(D.split(owed, n).map((p) => [p.week, p.amount]));
          note.innerHTML = html`<table class="split"><thead><tr><th scope="col">Week</th><th scope="col">Owed</th><th scope="col">This payment</th></tr></thead><tbody>${owed.map((x) => html`<tr><td>${weekName(x.week)}</td><td>${money(x.remaining)}</td><td>${money(got.get(x.week) || 0)}</td></tr>`)}</tbody></table>
            <p>${money(due)} owed in total, oldest week paid first.${tail}</p>`.s;
        }
        function weekList() {
          const on = isDate(el.paid_on.value) ? el.paid_on.value : view.now, own = D.monday(on);
          const keep = weekTouched ? el.week.value || week : null;
          weeks = picked ? D.memberWeeks(picked, data, on) : [];     // prices as they were on that date
          owed = D.summary(weeks, on).owed;
          const list = weeks.filter((w) => w.remaining || w.week === own || w.week === keep);
          const many = owed.length > 1;
          const want = (keep === "all" && many) || list.some((w) => w.week === keep) ? keep : many ? "all" : owed.length ? owed[0].week : list.some((w) => w.week === own) ? own : list.length ? list[0].week : "";
          const option = (value, text) => html`<option value="${value}" ${value === want ? new Safe("selected") : ""}>${text}</option>`;
          el.week.innerHTML = html`${many && option("all", "Everything owed")}${list.map((w) => option(w.week, weekName(w.week) + (w.week === view.week ? " (this week)" : "")))}`.s;
          amount();
        }
        function member() {
          const name = el.nick.value.trim().toLowerCase();
          const next = active.find((m) => m.nickname.toLowerCase() === name) || null;
          if (next !== picked) amountTouched = false;
          picked = next;
          el.nick.setCustomValidity(picked ? "" : "Pick a member who pays dues.");
          card.innerHTML = picked ? html`<a href="#/member/${picked.id}">${picked.full_name || picked.nickname}</a> ${contactLine(picked)}`.s : "";
          weekList();
        }
        el.nick.addEventListener("input", member);
        el.paid_on.addEventListener("change", weekList);
        el.week.addEventListener("change", () => { weekTouched = true; amountTouched = false; amount(); });
        el.amount.addEventListener("input", () => { amountTouched = true; amount(); });
        card.addEventListener("click", (e) => { if (e.target.closest("a")) form.closest("dialog").close(); });
        member();
        if (picked) el.amount.focus();
      },
      onSave: (v, form) => Store.addPayments(parts(form.elements).map((p) => ({ member_id: picked.id, week_start: p.week, paid_on: v.paid_on, amount: p.amount, notes: v.notes }))),
      done: () => "Payment submitted for " + picked.nickname
    });
  }

  function contactForm(memberId, week, markMissed) {
    const m = view.members.get(memberId), w = m.weeks.find((x) => x.week === week), r = w.record || {};
    const missed = markMissed || !!r.missed;
    const next = D.ifMissed(m, data, view.now, week);
    openForm({
      title: (markMissed ? "Not paid this week: " : "Contact: ") + m.nickname,
      action: markMissed ? "Mark as not paid" : "Save contact", danger: markMissed,
      body: html`
        <p class="lead">Week of ${weekName(week)}. ${money(w.remaining)} due.</p>
        ${markMissed && html`<p class="consequence">This is ${next.streak === 1 ? "the first miss" : "miss number " + next.streak + " in a row"}. ${next.from > view.now ? "From " + day(next.from) + " this week costs " : "This week now costs "}${money(next.debt)}, and ${m.nickname} owes ${money(next.total)} in total.${next.discipline ? " Disciplinary action applies." : ""}</p>`}
        <fieldset><legend>Has the member been contacted?</legend>
          <label class="radio"><input type="radio" name="contacted" value="yes" ${r.contacted || (!markMissed && !w.record) ? new Safe("checked") : ""}><span>Yes</span></label>
          <label class="radio"><input type="radio" name="contacted" value="no" ${r.contacted || (!markMissed && !w.record) ? "" : new Safe("checked")}><span>No</span></label></fieldset>
        <div class="two" data-contact>${field("Contacted on", dateInput("contacted_on", r.contacted_on || view.now, html`max="${view.now}"`))}
        ${field("How", html`<input name="contact_method" list="ways" maxlength="60" value="${r.contact_method || ""}"><datalist id="ways"><option>Phone</option><option>Text message</option><option>In person</option><option>Discord</option></datalist>`)}</div>
        ${field("Reason given", html`<textarea name="reason" rows="2" maxlength="1000">${r.reason || ""}</textarea>`)}
        ${field("Will pay on", dateInput("promised_on", r.promised_on), "Leave empty if no date was given.")}
        ${field("Notes", html`<textarea name="notes" rows="2" maxlength="2000">${r.notes || ""}</textarea>`)}`,
      onOpen(form) {
        const sync = () => { form.querySelector("[data-contact]").hidden = form.elements.contacted.value !== "yes"; };
        form.addEventListener("change", sync); sync();
      },
      onSave(v) {
        const yes = v.contacted === "yes";
        return Store.saveRecord({
          member_id: memberId, week_start: week, missed, contacted: yes,
          contacted_on: yes ? v.contacted_on || null : null, contact_method: yes ? v.contact_method : "",
          reason: v.reason, promised_on: v.promised_on || null, notes: v.notes
        });
      },
      done: markMissed ? m.nickname + " marked as not paid" : "Contact saved"
    });
  }

  // The usual ones, plus whatever members already have.
  const specialties = () => [...new Set(["Burglary", "Car theft", "Debt collection", "Drug dealing", "Extortion", "Fencing", "Forgery", "Fraud", "Getaway driving", "Hacking", "Laundering", "Lockpicking", "Smuggling", "Weapons dealing", ...data.members.flatMap((m) => m.specialties)])].sort();
  const tags = (m) => m.specialties.length > 0 && html`<ul class="tags">${m.specialties.map((x) => html`<li>${x}</li>`)}</ul>`;

  function memberForm(id) {
    const m = id ? data.members.find((x) => x.id === id) : { dues_from: view.now, specialties: [] };
    let list = [...m.specialties];
    const nextWeek = D.addDays(view.week, 7), history = m.pays_history || [];
    const paysNow = D.paysIn(m, nextWeek);   // includes a change already set for next week
    openForm({
      title: id ? "Edit " + m.nickname : "Add member", action: id ? "Save changes" : "Add member",
      body: html`
        <div class="two">${field("Real name", html`<input name="full_name" required maxlength="80" autocomplete="off" value="${m.full_name || ""}">`)}
        ${field("Nickname", html`<input name="nickname" required maxlength="40" autocomplete="off" value="${m.nickname || ""}">`)}
        ${field("Phone number", html`<input name="phone" required maxlength="40" autocomplete="off" value="${m.phone || ""}">`)}
        ${field("Burner (optional)", html`<input name="burner" maxlength="40" autocomplete="off" value="${m.burner || ""}">`)}</div>
        ${field("Residential address (optional)", html`<input name="address" maxlength="200" autocomplete="off" value="${m.address || ""}">`)}
        <div class="two">${field("Business of employment (optional)", html`<input name="business" maxlength="100" autocomplete="off" value="${m.business || ""}">`)}
        ${field("Employment rank (optional)", html`<input name="job_rank" maxlength="60" autocomplete="off" value="${m.job_rank || ""}">`)}</div>
        <div class="field"><label for="spec"><span class="label">Specialties (optional)</span></label>
          <ul class="tags" data-tags></ul>
          <div class="add-tag"><input id="spec" list="specs" maxlength="40" autocomplete="off"><button type="button" class="btn small" data-add>Add</button></div>
          <datalist id="specs">${specialties().map((x) => html`<option value="${x}"></option>`)}</datalist><small>Illegal ones. Add as many as apply.</small></div>
        ${field("Notes", html`<textarea name="notes" rows="2" maxlength="2000">${m.notes || ""}</textarea>`)}
        <fieldset><legend>Weekly dues</legend>
          <label class="choice"><input type="radio" name="pays" value="yes" ${paysNow ? new Safe("checked") : ""}><span><b>Pays dues</b><small>High enough in rank to pay every week.</small></span></label>
          <label class="choice"><input type="radio" name="pays" value="no" ${paysNow ? "" : new Safe("checked")}><span><b>Exempt</b><small>Street rats and low ranks. On the roster, nothing to pay.</small></span></label></fieldset>
        ${id && html`<div data-start hidden>${field("Starts", html`<select name="start"><option value="${view.week}">This week, ${day(view.week)}</option><option value="${nextWeek}">Next week, ${day(nextWeek)}</option></select>`, "Earlier weeks stay as they were. Anything already owed stays owed.")}</div>`}
        <div class="two">${field("Member since", dateInput("dues_from", m.dues_from, new Safe("required")), "If they pay dues, that whole week is due.")}
        ${field("Last day in the Brigade", dateInput("dues_to", m.dues_to), "Leave empty while they are in.")}</div>`,
      onOpen(form) {
        const input = form.querySelector("#spec"), box = form.querySelector("[data-tags]");
        const draw = () => { box.innerHTML = list.map((x, i) => html`<li>${x} <button type="button" data-drop="${i}" aria-label="Remove ${x}">Remove</button></li>`.s).join(""); };
        const add = () => {
          const text = input.value.trim();
          if (text && list.length < 20 && !list.some((x) => x.toLowerCase() === text.toLowerCase())) list.push(text);
          input.value = ""; draw();
        };
        form.querySelector("[data-add]").onclick = () => { add(); input.focus(); };
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
        box.addEventListener("click", (e) => { const b = e.target.closest("[data-drop]"); if (b) { list.splice(Number(b.dataset.drop), 1); draw(); input.focus(); } });
        const start = form.querySelector("[data-start]");
        if (start) form.addEventListener("change", () => { start.hidden = (form.elements.pays.value === "yes") === paysNow; });
        form.addEventListener("submit", add, true);   // keep one that was typed but not added
        draw();
      },
      onSave(v) {
        if (v.dues_to && v.dues_to < v.dues_from) throw new Error("The last day must be after the first day.");
        const { pays, start, ...row } = v, wants = pays === "yes";
        const pays_history = !id ? D.setPays([], wants, null) : wants === paysNow ? history : D.setPays(history, wants, start);
        return Store.saveMember({ ...row, pays_history, specialties: list, dues_to: v.dues_to || null, ...(id ? { id } : {}) });
      },
      done: id ? "Changes saved" : "Member added"
    });
  }

  function waiverForm(memberId, waiverId) {
    const w = waiverId ? data.waivers.find((x) => x.id === waiverId) : { member_id: memberId, start_date: view.now, end_date: D.sunday(view.week) };
    openForm({
      title: waiverId ? "Edit waiver" : "Waive payments", action: waiverId ? "Save changes" : "Waive payments",
      body: html`
        ${field("Member", html`<select name="member_id" required ${waiverId ? new Safe("disabled") : ""}><option value="">Choose a member</option>${members().filter((m) => !m.left || m.id === w.member_id).map((m) => html`<option value="${m.id}" ${m.id === w.member_id ? new Safe("selected") : ""}>${m.nickname}</option>`)}</select>`)}
        <div class="two">${field("Start date", dateInput("start_date", w.start_date, new Safe("required")))}${field("End date", dateInput("end_date", w.end_date, new Safe("required")))}</div>
        <p class="covers" aria-live="polite"></p>
        ${field("Reason", html`<textarea name="reason" rows="2" maxlength="1000">${w.reason || ""}</textarea>`, "Collectors see this.")}
        <p class="covers">A waiver also wipes the count of missed weeks and any disciplinary status.</p>`,
      onOpen(form) {
        const el = form.elements, text = form.querySelector(".covers[aria-live]");
        const show = () => {
          const a = el.start_date.value, b = el.end_date.value;
          if (!isDate(a) || !isDate(b)) { text.textContent = ""; return; }
          if (b < a) { text.textContent = "The end date is before the start date."; return; }
          const first = D.monday(a), last = D.monday(b), n = Math.round((Date.parse(last) - Date.parse(first)) / 6048e5) + 1;
          const m = view.members.get(w.member_id || el.member_id.value);
          const cancelled = m ? sum(m.weeks.filter((x) => x.week >= first && x.week <= last && x.week <= view.week), (x) => x.remaining) : 0;
          text.textContent = "Covers " + plural(n, "whole week") + ", " + day(first) + " to " + dayYear(D.sunday(last)) + "." + (cancelled ? " Cancels " + money(cancelled) + " owed for those weeks." : "")
            + (m && m.sum.total > cancelled ? " " + money(m.sum.total - cancelled) + " from other weeks stays owed." : "");
        };
        form.addEventListener("input", show); show();
      },
      onSave(v) {
        if (v.end_date < v.start_date) throw new Error("The end date is before the start date.");
        const row = { member_id: w.member_id || v.member_id, start_date: v.start_date, end_date: v.end_date, reason: v.reason };
        if (!waiverId) row.member_id = v.member_id;
        return Store.saveWaiver(waiverId ? { ...row, id: waiverId } : row);
      },
      done: waiverId ? "Waiver saved" : "Payments waived"
    });
  }

  function resolveForm(memberId) {
    const m = view.members.get(memberId), cur = m.sum.current, next = D.addDays(view.week, 7);
    const useNext = cur && cur.status === "missed";
    openForm({
      title: "Reset missed count: " + m.nickname, action: "Reset count",
      body: html`<p class="lead">The count goes back to zero and the disciplinary status ends. Back dues stay owed. If they are forgiven, waive those weeks.</p>
        ${field("Clean start from", html`<select name="week"><option value="${view.week}">This week</option><option value="${next}" ${useNext ? new Safe("selected") : ""}>Next week</option></select>`)}
        ${field("What was decided", html`<textarea name="notes" rows="3" maxlength="2000"></textarea>`)}`,
      onSave: (v) => Store.resolve({ member_id: memberId, week_start: v.week, notes: v.notes }),
      done: "Missed count reset"
    });
  }

  function disciplineForm(memberId) {
    const staff = data.profiles.filter((p) => p.role === "collector" || p.role === "boyar").sort((a, b) => a.display_name.localeCompare(b.display_name));
    openForm({
      title: "Log disciplinary action", action: "Save to log",
      body: html`
        ${field("Member", html`<select name="member_id" required><option value="">Choose a member</option>${members().filter((m) => !m.left || m.id === memberId).map((m) => html`<option value="${m.id}" ${m.id === memberId ? new Safe("selected") : ""}>${m.nickname}</option>`)}</select>`)}
        ${field("What was done", html`<input name="action" list="kinds" required maxlength="80" autocomplete="off"><datalist id="kinds">${kinds().map((k) => html`<option value="${k}"></option>`)}</datalist>`, "Pick from the list or type your own.")}
        <div class="two">${field("Date", dateInput("taken_on", view.now, html`required max="${view.now}"`))}
        ${field("Done by", html`<select name="taken_by" required>${staff.map((p) => html`<option value="${p.id}" ${p.id === me.id ? new Safe("selected") : ""}>${p.display_name}</option>`)}</select>`)}</div>
        ${field("Notes", html`<textarea name="notes" rows="3" maxlength="2000"></textarea>`)}`,
      onSave: (v) => Store.addDiscipline(v), done: "Saved to the log"
    });
  }
  // The usual kinds, plus whatever has been typed in before.
  const kinds = () => [...new Set(["Verbal warning", "Fine", "Extra work", "Beating", "Property taken", "Suspended", "Demoted", "Thrown out", ...data.discipline.filter((d) => !d.voided_at).map((d) => d.action)])];

  function voidLogForm(id) {
    const d = data.discipline.find((x) => x.id === id);
    openForm({
      title: "Void log entry", action: "Void entry", danger: true,
      body: html`<p class="lead">${d.action}, ${view.members.get(d.member_id).nickname}, ${dayYear(d.taken_on)}. It stays in the log, crossed out.</p>${field("Reason", html`<input name="reason" required maxlength="500">`)}`,
      onSave: (v) => Store.voidDiscipline(id, v.reason), done: "Entry voided"
    });
  }

  function voidForm(id) {
    const p = data.payments.find((x) => x.id === id), m = view.members.get(p.member_id);
    openForm({
      title: "Void payment", action: "Void payment", danger: true,
      body: html`<p class="lead">${money(p.amount)} from ${m.nickname}, paid ${dayYear(p.paid_on)}. It stays in the history, crossed out, and no longer counts.</p>
        ${field("Reason", html`<input name="reason" required maxlength="500">`)}`,
      onSave: (v) => Store.voidPayment(id, v.reason), done: "Payment voided"
    });
  }

  function randomPassword() {
    const set = "abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRTUVWXY34679";
    let text = "";
    while (text.length < 12) for (const b of crypto.getRandomValues(new Uint8Array(24))) if (b < 245 && text.length < 12) text += set[b % set.length];
    return text;
  }
  function userForm() {
    let made = null;
    openForm({
      title: "Add user", action: "Add user",
      body: html`
        ${field("Name shown to others", html`<input name="name" required minlength="2" maxlength="32" autocomplete="off">`)}
        ${field("Email", html`<input type="email" name="email" required autocomplete="off">`, "They sign in with this. No message is sent.")}
        ${field("Temporary password", html`<input name="password" required minlength="8" autocomplete="off" value="${randomPassword()}">`, "Copy it now and pass it on. They choose their own at first sign-in.")}
        <fieldset><legend>Access level</legend>
          <label class="choice"><input type="radio" name="role" value="collector" checked><span><b>Collector</b><small>${LEVELS.collector}</small></span></label>
          <label class="choice"><input type="radio" name="role" value="shooter"><span><b>Shooter</b><small>${LEVELS.shooter}</small></span></label>
          <label class="choice"><input type="radio" name="role" value="boyar"><span><b>Boyar</b><small>${LEVELS.boyar}</small></span></label></fieldset>
        <label class="choice" data-also><input type="checkbox" name="shooter" value="yes"><span><b>Also a Shooter</b><small>Adds the Targets page to a Collector or Boyar.</small></span></label>`,
      onOpen(form) { form.addEventListener("change", () => { form.querySelector("[data-also]").hidden = form.elements.role.value === "shooter"; }); },
      async onSave(v) {
        if (data.profiles.some((p) => p.display_name.toLowerCase() === v.name.toLowerCase())) throw new Error("Somebody already uses that name. Choose a different one.");
        await Store.addUser({ ...v, shooter: v.shooter === "yes" && v.role !== "shooter" }); made = v;
      },
      done: () => made.name + " added as " + ROLES[made.role] + (made.shooter && made.role !== "shooter" ? " and Shooter" : "")
    });
  }

  function passwordForm() {
    openForm({
      title: "Change password", action: "Change password",
      body: field("New password", html`<input type="password" name="password" required minlength="8" autocomplete="new-password">`, "At least 8 characters"),
      onSave: (v) => Store.changePassword(v.password), done: "Password changed"
    });
  }

  async function unmark(memberId, week) {
    const r = data.records.find((x) => x.member_id === memberId && x.week_start === week);
    const { updated_by, updated_at, ...row } = r;
    await Store.saveRecord({ ...row, missed: false });
    toast("Not-paid mark removed"); await refresh(true);
  }

  // ---------- Photos ----------
  const photos = new Map();   // "member id, time it changed" -> picture
  const photoBox = (m, asTarget) => m.photo_at && html`<div class="photo" ${asTarget ? new Safe('data-target="1"') : ""} data-photo="${m.id}" data-at="${m.photo_at}">${photos.has(m.id + m.photo_at) && html`<img src="${photos.get(m.id + m.photo_at)}" alt="Photo of ${m.nickname}">`}</div>`;
  async function fillPhotos() {
    for (const box of document.querySelectorAll("[data-photo]:empty")) {
      const { photo: id, at } = box.dataset, mine = me;
      try {
        const image = await (box.dataset.target ? Store.targetPhoto(id) : Store.photo(id));
        if (me !== mine && (!me || me.id !== mine.id || me.compromised)) return;
        if (!image) continue;
        photos.set(id + at, image);
        const img = new Image(); img.alt = "Photo"; img.src = image; box.replaceChildren(img);
      } catch (e) { box.textContent = "Photo could not be loaded."; }
    }
  }
  function photoForm(id) {
    const m = view.members.get(id), SIZE = 480;
    let pic = null, zoom = 1, x = 0, y = 0;
    openForm({
      title: (m.photo_at ? "Replace photo: " : "Add photo: ") + m.nickname, action: "Save photo",
      body: html`${field("Picture", html`<input type="file" name="file" accept="image/*" required>`, "A screenshot of the character. Never a photo of a real person.")}
        <div data-crop hidden><canvas width="${SIZE}" height="${SIZE}" tabindex="0" role="img" aria-label="Preview. Drag, or use the arrow keys, to move the picture."></canvas>
        ${field("Zoom", html`<input type="range" name="zoom" min="1" max="8" step="0.05" value="1">`, "Drag the picture so the face fills the square.")}</div>`,
      onOpen(form) {
        const canvas = form.querySelector("canvas"), ctx = canvas.getContext("2d"), el = form.elements;
        const draw = () => {
          const k = Math.max(SIZE / pic.width, SIZE / pic.height) * zoom, w = pic.width * k, h = pic.height * k;
          const mx = (w - SIZE) / 2, my = (h - SIZE) / 2;
          x = Math.min(mx, Math.max(-mx, x)); y = Math.min(my, Math.max(-my, y));
          ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, SIZE, SIZE);
          ctx.drawImage(pic, (SIZE - w) / 2 + x, (SIZE - h) / 2 + y, w, h);
        };
        el.file.addEventListener("change", async () => {
          const error = form.querySelector(".form-error"); error.hidden = true; pic = null;
          const file = el.file.files[0];
          if (file) try { pic = await createImageBitmap(file); } catch (e) { error.textContent = "That file is not a picture this browser can open. Use a JPG or PNG."; error.hidden = false; }
          form.querySelector("[data-crop]").hidden = !pic;
          if (pic) { zoom = 1; x = y = 0; el.zoom.value = 1; draw(); }
        });
        el.zoom.addEventListener("input", () => { const old = zoom; zoom = Number(el.zoom.value); x *= zoom / old; y *= zoom / old; draw(); });
        let from = null;
        canvas.addEventListener("pointerdown", (e) => { from = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
        canvas.addEventListener("pointermove", (e) => {
          if (!from) return;
          const k = SIZE / canvas.clientWidth; x += (e.clientX - from[0]) * k; y += (e.clientY - from[1]) * k; from = [e.clientX, e.clientY]; draw();
        });
        canvas.addEventListener("pointerup", () => { from = null; }); canvas.addEventListener("pointercancel", () => { from = null; });
        canvas.addEventListener("keydown", (e) => {
          const step = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] }[e.key];
          if (step) { e.preventDefault(); x += step[0]; y += step[1]; draw(); }
        });
      },
      async onSave(v, form) {
        if (!pic) throw new Error("Choose a picture first.");
        const canvas = form.querySelector("canvas");
        let q = 0.88, image = canvas.toDataURL("image/jpeg", q);
        while (image.length > 190000 && q > 0.3) image = canvas.toDataURL("image/jpeg", q -= 0.1);
        await Store.savePhoto(id, image);
      },
      done: "Photo saved"
    });
  }
  function greenForm(id) {
    const m = view.members.get(id);
    openForm({
      title: (m.green ? "Edit green light: " : "Green light: ") + m.nickname, action: m.green ? "Save" : "Give green light", danger: !m.green,
      body: html`<p class="lead">Every Shooter will see ${m.nickname} under Targets, with the photo and all personal details, but nothing about dues. Collectors who are not Shooters are not told.</p>
        ${field("Payout ($)", html`<input name="payout" type="number" inputmode="numeric" min="1" max="1000000000" step="1" value="${m.green && m.green.payout ? m.green.payout : ""}">`, "Optional. What the Shooter gets for the job. Shooters see this.")}
        ${field("Orders", html`<textarea name="notes" rows="3" maxlength="1000">${m.green ? m.green.notes : ""}</textarea>`, "Optional. Shooters see this.")}`,
      onSave: (v) => Store.greenLight(id, v.notes, v.payout ? Number(v.payout) : null), done: m.green ? "Green light saved" : m.nickname + " is greenlit"
    });
  }

  // ---------- Shared pieces ----------
  const contactLine = (m) => html`<span class="contact">${[m.phone, m.burner && "burner " + m.burner].filter(Boolean).join(", ") || "No phone number"}</span>`;
  const stamp = (w) => {
    const extra = w.status === "open" && w.paid ? "Part paid" : STATUS[w.status];
    return html`<span class="stamp s-${w.status}">${extra}</span>`;
  };
  const contactState = (r) => {
    if (!r || !(r.contacted || r.reason || r.promised_on || r.missed)) return "";
    const late = r.promised_on && r.promised_on < view.now;
    return html`<span class="contact-state">${r.contacted ? "Contacted" + (r.contacted_on ? " " + day(r.contacted_on) : "") : "Not contacted"}${r.reason ? ": " + r.reason : ""}
      ${r.promised_on && html`<b class="${late ? "overdue" : ""}">${late ? "Promised for " : "Will pay "}${day(r.promised_on)}</b>`}</span>`;
  };
  const canMark = (w) => w.status === "open" || w.status === "unmarked";
  const canPay = (w) => w.remaining > 0;
  // "$10,000 this week + $15,000 for 21 Dec + $30,000 for 14 Dec"
  const bill = (m) => {
    const list = [...m.sum.owed].reverse(), text = (w) => money(w.remaining) + (w.week === view.week ? " this week" : " for " + day(w.week));
    const rest = list.slice(3);
    return list.slice(0, 3).map(text).join(" + ") + (rest.length ? " + " + money(sum(rest, (w) => w.remaining)) + " for " + plural(rest.length, "older week") : "");
  };
  const actions = (m, w) => html`<div class="actions">
    ${(w.week === view.week ? w.status !== "waived" && m.sum.total > 0 : canPay(w)) && html`<button class="btn small primary" data-do="pay" data-id="${m.id}" ${w.week === view.week ? "" : html`data-week="${w.week}"`}>Submit payment</button>`}
    ${canMark(w) && html`<button class="btn small" data-do="miss" data-id="${m.id}" data-week="${w.week}">Not paid</button>`}
    ${w.status === "missed" && html`<button class="btn small" data-do="contact" data-id="${m.id}" data-week="${w.week}">Contact</button>`}</div>`;

  // ---------- Screens ----------
  function weekScreen(arg) {
    const week = isDate(arg) ? D.monday(arg) : view.week;
    const everyone = members().map((m) => ({ m, w: m.weeks.find((x) => x.week === week) })).filter((r) => r.w);
    const rows = everyone.filter((r) => r.w.status !== "exempt" || (week === view.week && r.m.sum.backDues));
    const exempt = everyone.filter((r) => r.w.status === "exempt").length;
    const rank = { open: 0, unmarked: 0, upcoming: 0, missed: 1, waived: 2, late: 3, paid: 3, exempt: 6 };
    const now = week === view.week;
    const names = ["To collect", "Not paid", "Waived, do not collect", "Paid", "Paid this week, still owes back dues", "Exempt now, still owes back dues"];
    const place = (r) => now && rank[r.w.status] === 3 && r.m.sum.backDues ? 4 : now && r.w.status === "exempt" && r.m.sum.backDues ? 5 : rank[r.w.status];
    const groups = [0, 1, 4, 5, 2, 3].map((i) => ({ name: names[i], rows: rows.filter((r) => place(r) === i) }));
    const got = now ? sum(data.payments.filter((p) => !p.voided_at && p.paid_on >= week && p.paid_on <= D.sunday(week)), (p) => p.amount) : sum(rows, (r) => r.w.paid);
    const open = now ? sum(members().filter((m) => !m.sum.current || m.sum.current.status !== "waived"), (m) => m.sum.total) : sum(rows, (r) => r.w.remaining), due = got + open;
    const loose = members().flatMap((m) => m.sum.unmarked.map((w) => ({ m, w })));
    const trouble = members().filter((m) => m.sum.discipline);
    const label = week === view.week ? "This week" : week === D.addDays(view.week, 7) ? "Next week" : week === D.addDays(view.week, -7) ? "Last week" : "Week";
    return html`
      <div class="page-head"><div><h1>${label}</h1><p class="sub">${weekName(week)}</p></div>
        <nav class="pager" aria-label="Week"><a class="btn small" href="#/week/${D.addDays(week, -7)}">Earlier</a>
        ${week !== view.week && html`<a class="btn small" href="#/week">This week</a>`}
        ${week <= view.week && html`<a class="btn small" href="#/week/${D.addDays(week, 7)}">Later</a>`}</nav></div>
      ${rows.length > 0 && html`<div class="till"><p><b>${money(got)}</b> ${now ? "collected this week" : "paid for this week"}, ${money(open)} still owed</p><progress max="${due || 1}" value="${Math.min(got, due)}" aria-label="Collected"></progress></div>`}
      ${week === view.week && trouble.length > 0 && html`<p class="notice bad"><b>Disciplinary action:</b> ${trouble.map((m, i) => html`${i ? ", " : ""}<a href="#/member/${m.id}">${m.nickname}</a>`)}. <a href="#/discipline">Open the log</a></p>`}
      ${week === view.week && loose.length > 0 && html`<p class="notice"><b>Never marked paid or not paid:</b> ${loose.slice(0, 8).map((x, i) => html`${i ? ", " : ""}<a href="#/member/${x.m.id}/${x.w.week}">${x.m.nickname}, ${weekName(x.w.week)}</a>`)}${loose.length > 8 ? " and " + (loose.length - 8) + " more" : ""}.</p>`}
      ${!rows.length && html`<div class="empty"><p>${data.members.length ? "Nobody has to pay this week." : boyar() ? "No members yet. Add the first one to start collecting." : "No members yet. A Boyar adds them."}</p>${!data.members.length && boyar() && html`<button class="btn primary" data-do="add-member">Add member</button>`}</div>`}
      ${exempt > 0 && html`<p class="aside">${plural(exempt, "member")} exempt from dues${rows.length < everyone.length ? ", not listed here" : ""}. <a href="#/members" data-do="show-exempt">See who</a></p>`}
      ${groups.filter((g) => g.rows.length).map((g) => html`<section class="group"><h2>${g.name} <span class="count">${g.rows.length}</span></h2>
        <ul class="ledger">${g.rows.map(({ m, w }) => html`<li>
          <div class="c-name"><a href="#/member/${m.id}/${w.week}">${m.nickname}</a>${contactLine(m)}</div>
          <div class="c-due"><b>${money(w.status === "waived" ? 0 : now ? m.sum.total || w.paid : w.remaining || w.paid)}</b><small>${w.status === "waived" ? why(w) : now && m.sum.backDues ? bill(m) : w.remaining && w.paid ? money(w.paid) + " of " + money(w.due) + " paid" : why(w)}</small></div>
          <div class="c-state">${m.sum.discipline && week === view.week && html`<span class="stamp s-missed">Disciplinary</span>`}${stamp(w)}${contactState(w.record)}${now && w.status === "waived" && m.sum.backDues > 0 && html`<small>${money(m.sum.backDues)} back dues on hold</small>`}</div>
          ${actions(m, w)}</li>`)}</ul></section>`)}`;
  }

  function calendarScreen(arg) {
    const sel = isDate(arg) ? arg : isDate(arg + "-01") ? null : view.now;
    const month = (isDate(arg) ? arg : isDate(arg + "-01") ? arg + "-01" : view.now).slice(0, 7);
    const first = month + "-01", start = D.monday(first);
    const shift = (n) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
    const pays = data.payments.filter((p) => !p.voided_at);
    const promises = data.records.filter((r) => {
      if (!r.promised_on) return false;
      const w = view.members.get(r.member_id).weeks.find((x) => x.week === r.week_start);
      return w && w.remaining > 0;
    });
    const on = (d) => ({ pays: pays.filter((p) => p.paid_on === d), due: promises.filter((r) => r.promised_on === d) });
    const nick = (id) => view.members.get(id).nickname;
    const weeks = [];
    for (let w = start; w.slice(0, 7) <= month; w = D.addDays(w, 7)) weeks.push(w);
    const cell = (d) => {
      const x = on(d), lines = [...[...new Set(x.pays.map((p) => p.member_id))].map((id) => html`<span class="ev">${nick(id)}</span>`), ...x.due.map((r) => html`<span class="ev promise">${nick(r.member_id)}</span>`)];
      const label = dayLong(d) + ". " + (x.pays.length ? plural(x.pays.length, "payment") + ", " + money(sum(x.pays, (p) => p.amount)) : "No payments") + (x.due.length ? ", " + plural(x.due.length, "payment") + " promised" : "");
      return html`<td class="${d.slice(0, 7) !== month ? "dim" : ""} ${d === view.now ? "today" : ""} ${d === sel ? "sel" : ""}"><a href="#/calendar/${d}" aria-label="${label}">
        <span class="num">${Number(d.slice(8))}</span>${x.pays.length > 0 && html`<b>${money(sum(x.pays, (p) => p.amount))}</b>`}${lines.slice(0, 3)}${lines.length > 3 && html`<span class="more">${lines.length - 3} more</span>`}</a></td>`;
    };
    const s = sel && on(sel);
    return html`
      <div class="page-head"><div><h1>${fmt(first, { month: "long", year: "numeric" })}</h1><p class="sub">${money(sum(pays.filter((p) => p.paid_on.slice(0, 7) === month), (p) => p.amount))} collected this month</p></div>
        <nav class="pager" aria-label="Month"><a class="btn small" href="#/calendar/${shift(-1)}">Earlier</a>${month !== view.now.slice(0, 7) && html`<a class="btn small" href="#/calendar">Today</a>`}<a class="btn small" href="#/calendar/${shift(1)}">Later</a></nav></div>
      <table class="cal"><thead><tr>${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => html`<th scope="col">${d}</th>`)}</tr></thead>
        <tbody>${weeks.map((w) => html`<tr>${[0, 1, 2, 3, 4, 5, 6].map((n) => cell(D.addDays(w, n)))}</tr>`)}</tbody></table>
      <p class="legend"><span class="ev">Paid</span> <span class="ev promise">Promised, still owed</span></p>
      ${sel && html`<section class="group day"><h2>${dayLong(sel)}</h2>
        ${!s.pays.length && !s.due.length && html`<p class="empty-line">No payments on this day.</p>`}
        ${s.pays.length > 0 && html`<ul class="plain">${s.pays.map((p) => payRow(p, true))}</ul>`}
        ${s.due.length > 0 && html`<h3>Promised for this day</h3><ul class="plain">${s.due.map((r) => html`<li><a href="#/member/${r.member_id}/${r.week_start}">${nick(r.member_id)}</a> <span>for the week of ${weekName(r.week_start)}${r.reason ? ". " + r.reason : ""}</span></li>`)}</ul>`}
        <p><a href="#/week/${D.monday(sel)}">Open this week’s list</a></p></section>`}`;
  }

  function payRow(p, withName) {
    const mayVoid = !p.voided_at && (boyar() || (p.recorded_by === me.id && Date.now() - Date.parse(p.created_at) < 864e5));
    return html`<li class="${p.voided_at ? "void" : ""}"><b>${money(p.amount)}</b> ${withName && html`<a href="#/member/${p.member_id}/${p.week_start}">${view.members.get(p.member_id).nickname}</a>`}
      <span>${withName ? "for the week of " + weekName(p.week_start) : "paid " + dayYear(p.paid_on)}, taken by ${who(p.recorded_by)}${p.notes ? ". " + p.notes : ""}${p.voided_at ? ". Voided by " + who(p.voided_by) + ": " + p.void_reason : ""}</span>
      ${mayVoid && html`<button class="link" data-do="void" data-id="${p.id}">Void</button>`}</li>`;
  }

  function membersScreen() {
    const q = search.toLowerCase();
    const list = members().filter((m) => (showLeft || !m.left) && (!roster || (roster === "green" ? !!m.green : (roster === "pays") === m.pays)) && [m.nickname, m.full_name, m.phone, m.burner, m.address, m.business, m.job_rank, ...m.specialties].some((x) => x.toLowerCase().includes(q)));
    const gone = members().filter((m) => m.left).length, here = members().filter((m) => showLeft || !m.left);
    return html`
      <div class="page-head"><div><h1>Members</h1></div>${boyar() && html`<button class="btn" data-do="add-member">Add member</button>`}</div>
      <div class="filters"><label class="field"><span>Find by name, number, business or specialty</span><input id="search" type="search" value="${search}" autocomplete="off"></label>
        ${field("Show", html`<select id="roster">${[["", "Whole roster, " + here.length], ["pays", "Pays dues, " + here.filter((m) => m.pays).length], ["exempt", "Exempt, " + here.filter((m) => !m.pays).length], ...(boyar() ? [["green", "Green light, " + here.filter((m) => m.green).length]] : [])].map(([k, v]) => html`<option value="${k}" ${k === roster ? new Safe("selected") : ""}>${v}</option>`)}</select>`)}
        ${gone > 0 && html`<label class="radio"><input id="show-left" type="checkbox" ${showLeft ? new Safe("checked") : ""}><span>Show ${gone} who left</span></label>`}</div>
      ${!list.length ? html`<div class="empty"><p>${data.members.length ? "Nobody matches." : boyar() ? "No members yet." : "No members yet. A Boyar adds them."}</p></div>` : html`
      <div class="scroll"><table class="people"><thead><tr><th scope="col">Member</th><th scope="col">Phone</th><th scope="col">Address</th><th scope="col">Employment</th><th scope="col">Specialties</th><th scope="col">This week</th><th scope="col" class="n">Owes in total</th></tr></thead>
      <tbody>${list.map((m) => html`<tr><th scope="row"><a href="#/member/${m.id}">${m.nickname}</a><small>${m.full_name}</small>${m.green && html`<small class="owed">Green light</small>`}</th>
        <td data-l="Phone">${m.phone}${m.burner && html`<small>Burner ${m.burner}</small>`}</td><td data-l="Address">${m.address}</td>
        <td data-l="Employment">${m.business}${m.job_rank && html`<small>${m.job_rank}</small>`}</td><td data-l="Specialties">${tags(m)}</td>
        <td data-l="This week">${m.sum.discipline ? html`<span class="stamp s-missed">Disciplinary</span>` : m.sum.current ? stamp(m.sum.current) : "No dues"}</td><td data-l="Owes in total" class="n">${m.sum.total ? money(m.sum.total) : "Nothing"}</td></tr>`)}</tbody></table></div>`}`;
  }

  function memberScreen(id, arg) {
    const m = view.members.get(id);
    if (!m) return html`<div class="empty"><p>That member is not in the list.</p><a class="btn" href="#/members">Open members</a></div>`;
    const wanted = isDate(arg) ? D.monday(arg) : view.week;
    const w = m.weeks.find((x) => x.week === wanted) || [...m.weeks].reverse().find((x) => x.week <= view.week) || m.weeks[0];
    const shown = m.weeks.slice(-24), never = m.weeks.every((x) => x.status === "exempt" && !x.payments.length);
    if (w && !shown.includes(w)) shown.unshift(w);
    const res = data.resolutions.filter((r) => r.member_id === id);
    return html`
      <div class="page-head"><div><h1>${m.nickname}</h1><p class="sub">${m.full_name}</p></div>
        ${boyar() && html`<div class="actions"><button class="btn small" data-do="edit-member" data-id="${id}">Edit member</button><button class="btn small" data-do="waive" data-id="${id}">Waive payments</button>${!m.green && html`<button class="btn small danger" data-do="green" data-id="${id}">Green light</button>`}</div>`}</div>
      ${m.green && html`<div class="notice bad"><p><b>Green light.</b> Given by ${who(m.green.updated_by)}, ${dayYear(m.green.updated_at.slice(0, 10))}. Shooters can see this member. Collectors who are not Shooters are not told. Payout: ${m.green.payout ? money(m.green.payout) : "not set"}.${m.green.notes ? " Orders: " + m.green.notes : ""}</p><div class="actions"><button class="btn small" data-do="green" data-id="${id}">Edit payout and orders</button><button class="btn small" data-do="call-off" data-id="${id}">Call off</button></div></div>`}
      ${m.sum.discipline && html`<div class="notice bad"><p><b>Disciplinary action.</b> Too many missed weeks in a row.${boyar() ? "" : " Only a Boyar can reset the count."}</p><div class="actions"><button class="btn small" data-do="log-action" data-id="${id}">Log action taken</button>${boyar() && html`<button class="btn small" data-do="resolve" data-id="${id}">Reset missed count</button>`}</div></div>`}
      <div class="member">
        <section class="card-side"><h2>Details</h2>${photoBox(m)}
          ${boyar() && html`<p class="photo-actions"><button class="link" data-do="photo" data-id="${id}">${m.photo_at ? "Replace photo" : "Add photo"}</button>${m.photo_at && html` <button class="link" data-do="drop-photo" data-id="${id}">Remove</button>`}</p>`}<dl>
          <dt>Real name</dt><dd>${m.full_name || "Not known"}</dd>
          <dt>Phone number</dt><dd>${m.phone || "Not known"}</dd>${m.burner && html`<dt>Burner</dt><dd>${m.burner}</dd>`}
          <dt>Residential address</dt><dd>${m.address || "Not known"}</dd><dt>Employment</dt><dd>${[m.job_rank, m.business].filter(Boolean).join(", ") || "Not known"}</dd>
          <dt>Specialties</dt><dd>${tags(m) || "None listed"}</dd>
          ${m.notes && html`<dt>Notes</dt><dd class="pre">${m.notes}</dd>`}<dt>Weekly dues</dt><dd>${m.pays ? "Pays" : "Exempt"}${m.pays !== m.paysNext ? (m.paysNext ? ", pays from " : ", exempt from ") + day(D.addDays(view.week, 7)) : ""}</dd><dt>Member</dt><dd>Since ${dayYear(m.dues_from)}${m.dues_to ? " to " + dayYear(m.dues_to) : ""}</dd>
          <dt>Missed in a row</dt><dd>${m.sum.streak}</dd></dl></section>
        ${m.sum.total > 0 && html`<section class="owes"><div class="week-head"><h2>Owes ${money(m.sum.total)}</h2>${(!m.sum.current || m.sum.current.status !== "waived") && html`<button class="btn small primary" data-do="pay" data-id="${id}">Submit payment</button>`}</div>
          <table class="split"><thead><tr><th scope="col">Week</th><th scope="col">Why</th><th scope="col">Owed now</th></tr></thead><tbody>${m.sum.owed.map((x) => html`<tr><td><a href="#/member/${id}/${x.week}">${weekName(x.week)}</a></td><td>${why(x)}${x.paid ? ", " + money(x.paid) + " paid" : ""}</td><td>${money(x.remaining)}</td></tr>`)}</tbody></table></section>`}
        <section class="book"><h2>Dues book</h2>${never ? html`<p class="empty-line">Exempt from dues. Nothing to collect.</p>` : w ? html`<ol class="slots">${shown.map((x) => html`<li><a href="#/member/${id}/${x.week}" class="${x === w ? "sel" : ""}" ${x === w ? new Safe('aria-current="true"') : ""}>
          <span class="slot-date">${day(x.week)}</span>${stamp(x)}<span class="slot-sum">${x.status === "waived" || x.status === "exempt" ? "" : money(x.due)}</span></a></li>`)}</ol>` : html`<p>No dues yet.</p>`}</section>
        ${w && !never && html`<section class="week"><div class="week-head"><h2>Week of ${weekName(w.week)}</h2>${stamp(w)}</div>
          <p class="week-due"><b>${money(w.remaining)}</b> ${w.remaining ? "still due" : "due"} <span>${why(w)}.${w.paid ? " " + money(w.paid) + " paid of " + money(w.due) + "." : ""}</span></p>
          ${w.waiver && html`<p>Waived by ${who(w.waiver.updated_by)}, ${day(w.waiver.start_date)} to ${dayYear(w.waiver.end_date)}.</p>`}
          <div class="actions">${canPay(w) && html`<button class="btn primary" data-do="pay" data-id="${id}" data-week="${w.week}">Submit payment</button>`}
            ${canMark(w) && html`<button class="btn danger" data-do="miss" data-id="${id}" data-week="${w.week}">Mark as not paid ${w.week === view.week ? "this week" : "that week"}</button>`}
            ${["open", "missed", "unmarked"].includes(w.status) && html`<button class="btn" data-do="contact" data-id="${id}" data-week="${w.week}">${w.record && w.record.contacted ? "Edit contact" : "Log contact"}</button>`}
            ${w.record && w.record.missed && html`<button class="btn" data-do="unmark" data-id="${id}" data-week="${w.week}">Remove not-paid mark</button>`}</div>
          ${w.record && html`<h3>Contact</h3><dl><dt>Contacted</dt><dd>${w.record.contacted ? "Yes" + (w.record.contacted_on ? ", " + dayYear(w.record.contacted_on) : "") + (w.record.contact_method ? ", " + w.record.contact_method.toLowerCase() : "") : "No"}</dd>
            <dt>Reason given</dt><dd>${w.record.reason || "None"}</dd><dt>Will pay on</dt><dd>${w.record.promised_on ? dayYear(w.record.promised_on) : "No date given"}</dd>
            ${w.record.notes && html`<dt>Notes</dt><dd class="pre">${w.record.notes}</dd>`}<dt>Entered by</dt><dd>${who(w.record.updated_by)}</dd></dl>`}
          <h3>Payments</h3>${allPays(id, w.week)}</section>`}
        ${data.discipline.some((d) => d.member_id === id) && html`<section class="week"><div class="week-head"><h2>Disciplinary log</h2><button class="btn small" data-do="log-action" data-id="${id}">Log action</button></div>${logTable(data.discipline.filter((d) => d.member_id === id))}</section>`}
        ${res.length > 0 && html`<section class="week"><h2>Missed count reset</h2><ul class="plain">${res.map((r) => html`<li><span>Clean start from ${dayYear(r.week_start)}, by ${who(r.updated_by)}${r.notes ? ". " + r.notes : ""}</span></li>`)}</ul></section>`}
      </div>`;
  }
  function allPays(id, week) {
    const list = data.payments.filter((p) => p.member_id === id && p.week_start === week).sort((a, b) => a.paid_on.localeCompare(b.paid_on));
    return list.length ? html`<ul class="plain">${list.map((p) => payRow(p))}</ul>` : html`<p class="empty-line">No payments for this week.</p>`;
  }

  function logTable(list, withName) {
    return html`<table class="people log"><thead><tr><th scope="col">Date</th>${withName && html`<th scope="col">Member</th>`}<th scope="col">Action</th><th scope="col">Done by</th><th scope="col">Notes</th><th scope="col"><span class="sr">Void</span></th></tr></thead>
      <tbody>${[...list].sort((a, b) => b.taken_on.localeCompare(a.taken_on) || b.created_at.localeCompare(a.created_at)).map((d) => {
        const mayVoid = !d.voided_at && (boyar() || (d.recorded_by === me.id && Date.now() - Date.parse(d.created_at) < 864e5));
        return html`<tr class="${d.voided_at ? "struck" : ""}"><td data-l="Date">${dayYear(d.taken_on)}</td>${withName && html`<td data-l="Member"><a href="#/member/${d.member_id}">${view.members.get(d.member_id).nickname}</a></td>`}
          <td data-l="Action"><b>${d.action}</b></td><td data-l="Done by">${who(d.taken_by)}${d.recorded_by !== d.taken_by && html`<small>Entered by ${who(d.recorded_by)}</small>`}</td>
          <td data-l="Notes">${d.notes}${d.voided_at && html`<small>Voided by ${who(d.voided_by)}: ${d.void_reason}</small>`}</td>
          <td class="n">${mayVoid && html`<button class="link" data-do="void-log" data-id="${d.id}">Void</button>`}</td></tr>`;
      })}</tbody></table>`;
  }
  function disciplineScreen() {
    const waiting = members().filter((m) => m.sum.discipline);
    const list = data.discipline.filter((d) => (!logMember || d.member_id === logMember) && (!logWho || d.taken_by === logWho));
    const pick = (id, label, all, value, options) => field(label, html`<select id="${id}"><option value="">${all}</option>${options.map(([k, v]) => html`<option value="${k}" ${k === value ? new Safe("selected") : ""}>${v}</option>`)}</select>`);
    const doers = [...new Set(data.discipline.map((d) => d.taken_by).filter(Boolean))].map((id) => [id, who(id)]);
    return html`<div class="page-head"><div><h1>Discipline</h1></div><button class="btn" data-do="log-action">Log action</button></div>
      ${waiting.length > 0 && html`<section class="group"><h2>Disciplinary status now <span class="count">${waiting.length}</span></h2><ul class="plain waivers">${waiting.map((m) => {
        const last = data.discipline.filter((d) => d.member_id === m.id && !d.voided_at).sort((a, b) => b.taken_on.localeCompare(a.taken_on))[0];
        return html`<li><a href="#/member/${m.id}">${m.nickname}</a><span>Owes ${money(m.sum.total)}. ${last ? "Last action: " + last.action + ", " + dayYear(last.taken_on) + "." : "No action logged yet."}</span>
          <span class="row-actions"><button class="link" data-do="log-action" data-id="${m.id}">Log action</button>${boyar() && html`<button class="link" data-do="resolve" data-id="${m.id}">Reset missed count</button>`}</span></li>`;
      })}</ul></section>`}
      <section class="group"><h2>Log</h2>
      ${data.discipline.length > 0 && html`<div class="filters">${pick("log-member", "Member", "Everyone", logMember, members().filter((m) => data.discipline.some((d) => d.member_id === m.id)).map((m) => [m.id, m.nickname]))}${pick("log-who", "Done by", "Anyone", logWho, doers)}</div>`}
      ${list.length ? html`<div class="scroll">${logTable(list, true)}</div>` : html`<div class="empty"><p>${data.discipline.length ? "No entries match." : "No disciplinary actions logged yet."}</p></div>`}</section>`;
  }

  function waiversScreen() {
    const list = [...data.waivers].sort((a, b) => b.end_date.localeCompare(a.end_date));
    const part = (title, rows) => rows.length > 0 && html`<section class="group"><h2>${title}</h2><ul class="plain waivers">${rows.map((w) => html`<li><a href="#/member/${w.member_id}">${view.members.get(w.member_id).nickname}</a>
      <span>${dayYear(w.start_date)} to ${dayYear(w.end_date)}, by ${who(w.updated_by)}${w.reason ? ". " + w.reason : ""}</span>
      <span class="row-actions"><button class="link" data-do="edit-waiver" data-id="${w.id}">Edit</button><button class="link" data-do="remove-waiver" data-id="${w.id}">Remove</button></span></li>`)}</ul></section>`;
    return html`<div class="page-head"><div><h1>Waivers</h1></div><button class="btn" data-do="waive">Waive payments</button></div>
      ${!list.length && html`<div class="empty"><p>No waivers. A waived member owes nothing and collectors are told not to go after them.</p></div>`}
      ${part("In force", list.filter((w) => D.monday(w.start_date) <= view.now && D.sunday(D.monday(w.end_date)) >= view.now))}
      ${part("Starting later", list.filter((w) => D.monday(w.start_date) > view.now))}
      ${part("Ended", list.filter((w) => D.sunday(D.monday(w.end_date)) < view.now))}`;
  }

  const LEVELS = {
    collector: "Sees everyone's dues and contact details, submits payments, marks weeks as not paid, logs disciplinary actions.",
    boyar: "Full access: members, photos, green lights, waivers, users and configuration.",
    shooter: "Sees only Targets: greenlit members and their details. Nothing about dues. Can also be added to a Collector or Boyar.",
    disabled: "Can sign in but sees nothing."
  };
  const ROLES = { pending: "Waiting for approval", collector: "Collector", shooter: "Shooter", boyar: "Boyar", disabled: "No access" };
  function configScreen() {
    const p = D.policyFor(data.policies, view.week), coming = data.policies.filter((x) => x.effective_week > view.week);
    const num = (name, label, value, min, max, hint) => field(label, html`<input type="number" name="${name}" value="${value}" min="${min}" max="${max}" step="1" required>`, hint);
    return html`<div class="page-head"><div><h1>Configuration</h1></div></div>
      <section class="panel"><h2>Weekly dues</h2>
        ${coming.map((c) => html`<p class="notice">From ${dayYear(c.effective_week)} the weekly amount is ${money(c.weekly_amount)}.</p>`)}
        <form id="policy-form" novalidate><div class="two">
          ${num("weekly_amount", "Weekly amount ($)", p.weekly_amount, 1, 100000000)}
          ${num("discipline_after", "Disciplinary action after", p.discipline_after, 1, 52, "Missed weeks in a row")}
          ${num("second_pct", "Increase on a missed payment (%)", p.second_pct, 0, 1000, "Added when the next week starts")}
          ${num("third_pct", "Further increase a week later (%)", p.third_pct, 0, 1000, "Added to the already increased amount")}
          ${field("Applies from", html`<select name="effective_week"><option value="${D.addDays(view.week, 7)}">Next week, ${day(D.addDays(view.week, 7))}</option><option value="${view.week}">This week, ${day(view.week)}</option></select>`, "Earlier weeks keep the old amounts.")}</div>
          <p class="policy-preview" aria-live="polite"></p><p class="form-error" role="alert" hidden></p>
          <button class="btn primary" type="submit">Save dues</button></form></section>
      <section class="panel"><h2>Names</h2><p>Shown at the top of every page and on the sign-in page, which anyone with the link can see.</p>
        <form id="names-form" novalidate><div class="two">
          ${field("App name", html`<input name="app_name" required maxlength="40" value="${names.app_name}">`)}
          ${field("Faction name", html`<input name="faction" maxlength="60" value="${names.faction}">`)}</div>
          <p class="form-error" role="alert" hidden></p><button class="btn primary" type="submit">Save names</button></form></section>`;
  }
  function compromiseForm(id, value) {
    const p = data.profiles.find((x) => x.id === id);
    openForm({
      title: (value ? "Mark as compromised: " : "Restore access: ") + p.display_name, action: value ? "Mark as compromised" : "Restore access", danger: value,
      body: html`<p class="lead">${value ? "Use this when they are arrested or lose their phone. The account can still sign in, but sees " + (p.role === "shooter" ? "nothing" : "only member nicknames") + ". It cannot do anything, see its own past entries, or change its password." : "They get back the access level " + ROLES[p.role] + " and everything that comes with it. If the authorities may know the password, change it first (see README)."}</p>
        ${field("Reason", html`<textarea name="reason" rows="2" maxlength="1000"></textarea>`, "Only Boyars see this.")}`,
      onSave: (v) => Store.setCompromised(id, value, v.reason),
      done: value ? p.display_name + " is locked down" : p.display_name + " has access again"
    });
  }
  function usersScreen() {
    const events = [...data.security].sort((a, b) => b.created_at.localeCompare(a.created_at));
    const since = (x) => { const e = events.find((y) => y.profile_id === x.id); return "Compromised" + (e ? " since " + dayYear(utc(e).slice(0, 10)) + ", marked by " + who(e.recorded_by) : ""); };
    const people = [...data.profiles].sort((a, b) => (b.role === "pending") - (a.role === "pending") || a.display_name.localeCompare(b.display_name));
    return html`<div class="page-head"><div><h1>Users</h1></div><button class="btn" data-do="add-user">Add user</button></div>
      <section class="panel"><ul class="plain access">${people.map((x) => html`<li class="${x.compromised ? "locked" : x.role === "pending" ? "wait" : ""}"><div class="person"><b>${x.display_name}</b>
          <small>${x.compromised ? since(x) : x.id === me.id ? "You" : x.role === "pending" ? "Signed up on their own and is waiting" : x.must_change_password ? "Has not chosen their own password yet" : ""}</small></div>
          <label><span class="sr">Access level for ${x.display_name}</span><select data-role="${x.id}" ${x.id === me.id ? new Safe("disabled") : ""}>${Object.entries(ROLES).filter(([k]) => k !== "pending" || x.role === "pending").map(([k, v]) => html`<option value="${k}" ${k === x.role ? new Safe("selected") : ""}>${v}</option>`)}</select></label>
          ${["collector", "boyar"].includes(x.role) && html`<label class="radio"><input type="checkbox" data-shooter="${x.id}" ${x.shooter ? new Safe("checked") : ""}><span>Also a Shooter<span class="sr">: ${x.display_name}</span></span></label>`}
          ${x.id !== me.id && (["collector", "shooter", "boyar"].includes(x.role) || x.compromised) && html`<button class="btn small ${x.compromised ? "" : "danger"}" data-do="${x.compromised ? "restore" : "compromise"}" data-id="${x.id}">${x.compromised ? "Restore access" : "Mark as compromised"}</button>`}</li>`)}</ul></section>
      <section class="panel"><h2>Access levels</h2><dl class="levels">${["collector", "shooter", "boyar", "disabled"].map((k) => html`<dt>${ROLES[k]}</dt><dd>${LEVELS[k]}</dd>`)}</dl>
        <p>A change applies at once. People can also create an account themselves on the sign-in page; they see nothing until you choose a level here.</p></section>
      ${events.length > 0 && html`<section class="panel"><h2>Security log</h2><ul class="plain">${events.map((e) => html`<li><b>${who(e.profile_id)}</b><span>${e.compromised ? "Marked as compromised" : "Access restored"} ${dayYear(utc(e).slice(0, 10))} at ${utc(e).slice(11, 16)} UTC, by ${who(e.recorded_by)}${e.notes ? ". " + e.notes : ""}</span></li>`)}</ul></section>`}`;
  }
  // A form that sits on the page instead of in a dialog.
  function pageForm(id, read, onSave) {
    const form = document.getElementById(id);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const err = form.querySelector(".form-error"), bad = form.querySelector(":invalid");
      err.hidden = true;
      if (bad) { err.textContent = bad.closest("label").querySelector("span").textContent + ": " + bad.validationMessage; err.hidden = false; bad.focus(); return; }
      try { await onSave(read()); } catch (x) { err.textContent = explain(x); err.hidden = false; }
    };
    return form;
  }
  function wireConfig() {
    const values = (id) => [...new FormData(document.getElementById(id))];
    const read = () => Object.fromEntries(values("policy-form").map(([k, v]) => [k, k === "effective_week" ? v : Number(v)]));
    const form = pageForm("policy-form", read, async (v) => { await Store.savePolicy(v); toast("Dues saved"); await refresh(true); });
    const preview = () => {
      const p = read(), second = D.grow(p, p.weekly_amount, 0);
      form.querySelector(".policy-preview").textContent = `Every new week costs ${money(p.weekly_amount)}. If missed, it becomes ${money(second)} the next week and ${money(D.grow(p, second, 1))} the week after, then stays there. Disciplinary action at ${p.discipline_after} missed in a row.`;
    };
    form.addEventListener("input", preview); preview();
    pageForm("names-form", () => Object.fromEntries(values("names-form").map(([k, v]) => [k, v.trim()])), async (v) => {
      if (!v.app_name) throw new Error("App name can't be empty.");
      await Store.saveNames(v); names = v; toast("Names saved"); render();
    });
  }

  // ---------- Frame and routing ----------
  function render() {
    if (!me) return signInScreen();
    if (me.role === "pending" || me.role === "disabled") return waitingScreen();
    if (me.compromised) return restrictedScreen();
    if (me.must_change_password) return ownPasswordScreen();
    if (me.role === "shooter") return targets ? shooterScreen() : undefined;
    const [, name = "week", a, b] = location.hash.split("/");
    const tabs = [["week", "This week"], ["calendar", "Calendar"], ["members", "Members"], ["discipline", "Discipline"]].concat(shooter() ? [["targets", "Targets"]] : []).concat(boyar() ? [["waivers", "Waivers"], ["users", "Users"], ["config", "Configuration"]] : []);
    const screens = { targets: () => targetScreen(), target: () => targetScreen(a), week: () => weekScreen(a), calendar: () => calendarScreen(a), members: membersScreen, member: () => memberScreen(a, b), discipline: disciplineScreen, waivers: waiversScreen, users: usersScreen, config: configScreen };
    const allowed = screens[name] && (boyar() || !["waivers", "users", "config"].includes(name)) && (shooter() || !["targets", "target"].includes(name)) ? name : "week";
    const tab = allowed === "member" ? "members" : allowed === "target" ? "targets" : allowed;
    const focus = document.activeElement && document.activeElement.id, caret = focus === "search" ? document.activeElement.selectionStart : 0;
    const waiting = boyar() ? data.profiles.filter((p) => p.role === "pending").length : 0;
    document.title = tabs.find((t) => t[0] === tab)[1] + ", " + names.app_name;
    app.innerHTML = html`
      ${Store.demo && html`<p class="demo">Demo with made-up members. Nothing is shared or kept. See README.md to connect the real database.</p>`}
      <header class="top"><a class="brand" href="#/week"><b>${names.app_name}</b><span>${names.faction}</span></a>
        <nav aria-label="Main">${tabs.map(([k, v]) => html`<a href="#/${k}" ${k === tab ? new Safe('aria-current="page"') : ""}>${v}${k === "users" && waiting ? html` <span class="count">${waiting}</span>` : ""}</a>`)}</nav>
        <div class="me"><button class="btn primary" data-do="pay">Submit payment</button>
        <details><summary>${me.display_name}</summary><div class="menu"><span>${ROLES[me.role]}${me.role !== "shooter" && shooter() ? " and Shooter" : ""}</span>${!Store.demo && html`<button class="link" data-do="password">Change password</button>`}<button class="link" data-do="sign-out">${Store.demo ? "Switch role" : "Sign out"}</button></div></details></div></header>
      <main id="main" tabindex="-1">${screens[allowed]()}</main>
      <footer>Fictional roleplay tool for GTA World. In-game money only. Dates use server time (UTC).</footer>`.s;
    if (allowed === "config") wireConfig();
    fillPhotos();
    if (focus) { const el = document.getElementById(focus); if (el) { el.focus(); if (focus === "search") el.setSelectionRange(caret, caret); } }
  }

  // Targets: a list of nicknames, and one page per target. Never shows anything about dues.
  function targetScreen(id) {
    const t = targets.find((x) => x.id === id);
    if (!t) return html`<div class="page-head"><div><h1>Targets</h1></div></div>
      ${targets.length ? html`<ul class="target-list">${targets.map((x) => html`<li><a href="#/target/${x.id}">${x.nickname}${x.payout && html`<span class="payout">${money(x.payout)}</span>`}</a></li>`)}</ul>` : html`<div class="empty"><p>No targets right now.</p></div>`}`;
    const line = (label, value) => html`<dt>${label}</dt><dd class="pre">${value || "Not known"}</dd>`;
    return html`<div class="page-head"><div><h1>${t.nickname}</h1><p class="sub">${t.full_name}</p></div><a class="btn small" href="#/targets">All targets</a></div>
      <p class="payout-line">Payout <b>${t.payout ? money(t.payout) : "not set"}</b></p>
      ${t.orders && html`<div class="notice bad"><p class="pre"><b>Orders:</b> ${t.orders}</p></div>`}
      <section class="panel target">${photoBox(t, true) || html`<p class="empty-line">No photo.</p>`}<dl>
        ${line("Real name", t.full_name)}${line("Nickname", t.nickname)}${line("Phone number", t.phone)}${t.burner && line("Burner", t.burner)}
        ${line("Residential address", t.address)}${line("Business of employment", t.business)}${line("Employment rank", t.job_rank)}
        <dt>Specialties</dt><dd>${tags(t) || "None listed"}</dd>${t.notes && line("Notes", t.notes)}</dl></section>`;
  }
  // Somebody who is only a Shooter gets this frame, with nothing else in it.
  function shooterScreen() {
    const [, name, id] = location.hash.split("/");
    document.title = "Targets, " + names.app_name;
    app.innerHTML = html`
      ${Store.demo && html`<p class="demo">Demo with made-up members. Nothing is shared or kept.</p>`}
      <header class="top"><a class="brand" href="#/targets"><b>${names.app_name}</b><span>${names.faction}</span></a>
        <nav aria-label="Main"><a href="#/targets" aria-current="page">Targets</a></nav>
        <div class="me"><details><summary>${me.display_name}</summary><div class="menu"><span>${ROLES[me.role]}${me.role !== "shooter" && shooter() ? " and Shooter" : ""}</span>${!Store.demo && html`<button class="link" data-do="password">Change password</button>`}<button class="link" data-do="sign-out">${Store.demo ? "Switch role" : "Sign out"}</button></div></details></div></header>
      <main id="main" tabindex="-1">${targetScreen(name === "target" ? id : null)}</main>
      <footer>Fictional roleplay tool for GTA World. In-game money only. Dates use server time (UTC).</footer>`.s;
    fillPhotos();
  }
  function signInScreen(mode) {
    document.title = names.app_name;
    const join = mode === "join";
    app.innerHTML = html`<main class="gate"><div class="gate-book"><h1>${names.app_name}</h1><p>${names.faction} dues book</p>
      ${Store.demo ? html`<p>This is a demo with made-up members. Pick a role to look around.</p>
        <button class="btn primary" data-demo="boyar">Enter as a Boyar</button><button class="btn" data-demo="collector">Enter as a Collector</button><button class="btn" data-demo="shooter">Enter as a Shooter</button>`
      : html`<form novalidate>${join && field("Name shown to others", html`<input name="name" required minlength="2" maxlength="32" autocomplete="nickname">`)}
        ${field("Email", html`<input type="email" name="email" required autocomplete="username">`, join ? "Only used to sign in. Other collectors do not see it." : "")}
        ${field("Password", html`<input type="password" name="password" required minlength="${join ? 8 : 1}" autocomplete="${join ? "new-password" : "current-password"}">`, join ? "At least 8 characters. Do not reuse one." : "")}
        <p class="form-error" role="alert" hidden></p><button class="btn primary" type="submit">${join ? "Create account" : "Sign in"}</button></form>
        <button class="link" data-gate="${join ? "in" : "join"}">${join ? "I already have an account" : "Create an account"}</button>`}
      <p class="fine">Fictional roleplay tool for GTA World. In-game money only.</p></div></main>`.s;
    const form = app.querySelector("form");
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      const err = form.querySelector(".form-error"), bad = form.querySelector(":invalid"), v = Object.fromEntries(new FormData(form));
      err.hidden = true;
      if (bad) { err.textContent = bad.closest("label").querySelector("span").textContent + ": " + bad.validationMessage; err.hidden = false; bad.focus(); return; }
      const button = form.querySelector("[type=submit]"); button.disabled = true;
      try { if (join) await Store.signUp(v.name.trim(), v.email.trim(), v.password); else await Store.signIn(v.email.trim(), v.password); await enter(); }
      catch (x) { err.textContent = explain(x); err.hidden = false; button.disabled = false; }
    };
  }
  // Deliberately says nothing about why, in case the wrong person is holding the phone.
  let nicknames = [];
  function restrictedScreen() {
    document.title = names.app_name;
    app.innerHTML = html`<main class="gate"><div class="gate-book"><h1>Members</h1><p>This account has limited access.</p>
      ${nicknames.length ? html`<ul class="nicks">${nicknames.map((n) => html`<li>${n}</li>`)}</ul>` : html`<p class="empty-line">Nothing to show.</p>`}
      <button class="link" data-do="sign-out">Sign out</button></div></main>`.s;
  }
  function ownPasswordScreen() {
    app.innerHTML = html`<main class="gate"><div class="gate-book"><h1>Choose your password</h1><p>Welcome, ${me.display_name}. A Boyar made this account, so replace the temporary password before you go on.</p>
      <form id="own-form" novalidate>${field("New password", html`<input type="password" name="password" required minlength="8" autocomplete="new-password">`, "At least 8 characters. Do not reuse one.")}
      <p class="form-error" role="alert" hidden></p><button class="btn primary" type="submit">Save password</button></form>
      <button class="link" data-do="sign-out">Sign out</button></div></main>`.s;
    pageForm("own-form", () => app.querySelector("[name=password]").value, async (v) => { await Store.changePassword(v); await enter(); });
  }
  function waitingScreen() {
    app.innerHTML = html`<main class="gate"><div class="gate-book"><h1>${me.role === "pending" ? "Waiting for a Boyar" : "No access"}</h1>
      <p>${me.role === "pending" ? "Your account is ready, " + me.display_name + ". A Boyar has to approve it before you can see anything." : "A Boyar has closed your access."}</p>
      <button class="btn primary" data-do="recheck">Check again</button><button class="link" data-do="sign-out">Sign out</button></div></main>`.s;
  }
  async function enter() {
    me = await Store.me();
    raw = ""; data = null; view = null; targets = null; photos.clear(); nicknames = []; search = "";
    document.querySelectorAll("dialog").forEach((d) => d.close());
    if (me && me.compromised) { render(); nicknames = await Store.nicknames(); return render(); }
    if (me && ["collector", "shooter", "boyar"].includes(me.role) && !me.must_change_password) await refresh(true); else render();
  }
  // Pick up other people's entries, and changes to your own access. The access check also runs while
  // the tab is in the background, so a locked account is wiped from the screen before anyone returns to it.
  let lastLoad = 0;
  async function sync() {
    if (!me || Store.demo) return;
    try {
      const now = await Store.me();
      if (!me) return;
      if (!now || now.role !== me.role || now.compromised !== me.compromised || now.shooter !== me.shooter) return await enter();
      me = now;
      if ((data || targets) && !document.hidden && Date.now() - lastLoad > 55000) { lastLoad = Date.now(); await refresh(false); }
    } catch (e) { /* offline for a moment: the next round tries again */ }
  }

  const DO = {
    pay: (d) => paymentForm(d.id, d.week), miss: (d) => contactForm(d.id, d.week, true), contact: (d) => contactForm(d.id, d.week, false),
    unmark: (d) => unmark(d.id, d.week), void: (d) => voidForm(d.id), "log-action": (d) => disciplineForm(d.id), "void-log": (d) => voidLogForm(d.id), "add-member": () => memberForm(), "edit-member": (d) => memberForm(d.id),
    waive: (d) => waiverForm(d.id), "edit-waiver": (d) => waiverForm(null, d.id), resolve: (d) => resolveForm(d.id), password: passwordForm, "add-user": userForm, photo: (d) => photoForm(d.id), green: (d) => greenForm(d.id),
    "call-off": (d) => openForm({
      title: "Call off: " + view.members.get(d.id).nickname, action: "Call off", body: html`<p class="lead">Shooters stop seeing this member straight away. The orders are deleted.</p>`,
      onSave: () => Store.callOff(d.id), done: "Called off"
    }),
    "drop-photo": (d) => openForm({
      title: "Remove photo", action: "Remove photo", danger: true, body: html`<p class="lead">The photo of ${view.members.get(d.id).nickname} is deleted.</p>`,
      onSave: () => Store.removePhoto(d.id), done: "Photo removed"
    }), "show-exempt": () => { roster = "exempt"; search = ""; }, compromise: (d) => compromiseForm(d.id, true), restore: (d) => compromiseForm(d.id, false),
    "remove-waiver": (d) => openForm({
      title: "Remove waiver", action: "Remove waiver", danger: true,
      body: html`<p class="lead">Every week it covered becomes due again, including past weeks. To stop it early, edit the end date instead.</p>`,
      onSave: () => Store.removeWaiver(d.id), done: "Waiver removed"
    }),
    "sign-out": async () => { await Store.signOut(); me = null; data = null; targets = null; photos.clear(); raw = ""; history.replaceState(null, "", "#/week"); render(); }, recheck: enter
  };
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-do],[data-demo],[data-gate]");
    const menu = document.querySelector("details[open]");
    if (menu && !menu.contains(e.target)) menu.open = false;
    if (!t) return;
    try {
      if (t.dataset.demo) { await Store.signIn(t.dataset.demo); await enter(); }
      else if (t.dataset.gate) signInScreen(t.dataset.gate);
      else await DO[t.dataset.do](t.dataset);
    } catch (x) { toast(explain(x), true); }
  });
  document.addEventListener("input", (e) => { if (e.target.id === "search") { search = e.target.value; render(); } });
  document.addEventListener("change", async (e) => {
    if (e.target.id === "roster") { roster = e.target.value; render(); }
    if (e.target.id === "log-member") { logMember = e.target.value; render(); }
    if (e.target.id === "log-who") { logWho = e.target.value; render(); }
    if (e.target.id === "show-left") { showLeft = e.target.checked; render(); }
    if (e.target.dataset.shooter) {
      const self = e.target.dataset.shooter === me.id;
      try { await Store.setShooter(e.target.dataset.shooter, e.target.checked); toast(e.target.checked ? "Now also a Shooter" : "No longer a Shooter"); } catch (x) { toast(explain(x), true); }
      if (self) await enter(); else await refresh(true);
    }
    if (e.target.dataset.role) {
      try { await Store.setRole(e.target.dataset.role, e.target.value); toast("Access changed"); } catch (x) { toast(explain(x), true); }
      await refresh(true);
    }
  });
  addEventListener("hashchange", () => {
    if (!data && !targets) return;
    render();
    if (!/^#\/(calendar|member\/)/.test(location.hash)) scrollTo(0, 0);
  });
  addEventListener("focus", () => { lastLoad = 0; sync(); });
  setInterval(sync, 15000);
  Store.onSignOut(() => { if (me) { me = null; data = null; targets = null; photos.clear(); raw = ""; render(); } });
  Store.names().then((n) => { if (n) { names = n; if (me === null || data || targets) render(); } }).catch(() => { /* keep the default names */ });
  enter().catch((x) => { me = null; render(); toast(explain(x), true); });
})();
