// Run with: node --test tests/logic.test.js
const { test } = require("node:test");
const assert = require("node:assert");
const D = require("../js/logic.js");
const W = ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"];
const m = { id: "m", dues_from: W[0], dues_to: null };
const pol = { effective_week: "2020-01-06", weekly_amount: 10000, second_pct: 50, third_pct: 100, discipline_after: 4 };
const base = (o) => ({ payments: [], records: [], waivers: [], resolutions: [], policies: [pol], ...o });
const miss = (...i) => i.map((n) => ({ member_id: "m", week_start: W[n], missed: true }));
const pay = (n, amount, on, x) => ({ member_id: "m", week_start: W[n], amount, paid_on: on || W[n], ...x });
const run = (o, now, mem) => D.memberWeeks(mem || m, base(o), now || "2026-12-31");
const left = (w) => w.map((x) => x.remaining);
const at = (n, o) => D.summary(run(o, W[n]), W[n]);

test("weeks start on Monday, also across New Year", () => {
  assert.equal(D.monday("2026-12-31"), "2026-12-28");
  assert.equal(D.monday("2027-01-03"), "2026-12-28");
  assert.equal(D.monday("2026-12-28"), "2026-12-28");
});
test("the agreed example: 10,000, then 25,000, then 55,000", () => {
  assert.equal(at(0, { records: miss(0) }).total, 10000);
  assert.equal(at(1, { records: miss(0) }).total, 10000 + 15000);
  assert.equal(at(2, { records: miss(0, 1) }).total, 10000 + 15000 + 30000);
  assert.deepEqual(left(run({ records: miss(0, 1) }, W[2])).slice(0, 3), [30000, 15000, 10000]);
});
test("a missed payment stops growing at 30,000; discipline at the 4th miss", () => {
  assert.equal(at(3, { records: miss(0, 1, 2) }).total, 85000);
  assert.equal(at(3, { records: miss(0, 1, 2) }).discipline, false);
  const s = at(4, { records: miss(0, 1, 2, 3) });
  assert.equal(s.total, 115000); assert.equal(s.discipline, true); assert.equal(s.streak, 4);
});
test("only the unpaid part grows", () => {
  const o = { records: miss(0), payments: [pay(0, 4000)] };
  assert.equal(run(o, W[1])[0].remaining, 9000); assert.equal(run(o, W[2])[0].remaining, 18000);
  assert.equal(run({ records: miss(0), payments: [pay(0, 5000, W[1])] }, W[2])[0].remaining, 20000);
});
test("the price is the one on the day of payment", () => {
  assert.equal(run({ records: miss(0), payments: [pay(0, 15000, "2026-12-13")] }, W[3])[0].status, "late");
  assert.equal(run({ records: miss(0), payments: [pay(0, 15000, W[2])] }, W[3])[0].remaining, 15000);
});
test("marked not paid, then pays before the week ends: counts as paid", () => {
  const w = run({ records: miss(0), payments: [pay(0, 10000, "2026-12-06")] });
  assert.equal(w[0].status, "paid"); assert.equal(w[0].remaining, 0); assert.equal(w[0].streak, 0);
});
test("voided payments are ignored", () => {
  assert.equal(run({ payments: [pay(0, 10000, W[0], { voided_at: "x" })] })[0].status, "unmarked");
});
test("waiver: nothing due, count wiped, older debts do not grow meanwhile", () => {
  const o = { records: miss(0, 1), waivers: [{ member_id: "m", start_date: "2026-12-10", end_date: "2026-12-14" }] };
  assert.deepEqual(run(o).slice(0, 4).map((x) => x.status), ["missed", "waived", "waived", "unmarked"]);
  assert.deepEqual(left(run(o, W[2])).slice(0, 3), [10000, 0, 0]);
  assert.equal(run(o, W[3])[0].remaining, 15000); assert.equal(run(o, W[4])[0].remaining, 30000);
});
test("a waiver wipes the missed count and the disciplinary action", () => {
  const waivers = [{ member_id: "m", start_date: W[4], end_date: W[4] }];
  let s = at(4, { records: miss(0, 1, 2, 3), waivers });
  assert.equal(s.streak, 0); assert.equal(s.discipline, false);
  s = at(4, { records: miss(0, 1, 2, 4), waivers: [{ member_id: "m", start_date: W[3], end_date: W[3] }] });
  assert.equal(s.streak, 1); assert.equal(s.discipline, false);
});
test("a waiver cancels the grown debt of its own weeks only", () => {
  const o = { records: miss(0, 1, 2), waivers: [{ member_id: "m", start_date: W[0], end_date: "2026-12-13" }] };
  assert.deepEqual(left(run(o, W[4])).slice(0, 5), [0, 0, 30000, 10000, 10000]);
});
test("a missed payment never passes 30,000", () => {
  assert.equal(run({ records: miss(0) }, "2027-12-31")[0].remaining, 30000);
});
test("exempt members owe nothing, and a promotion starts the dues from that week", () => {
  const exempt = { ...m, pays_history: D.setPays([], false, null) };
  let w = run({}, undefined, exempt);
  assert.ok(w.every((x) => x.status === "exempt" && x.due === 0)); assert.equal(D.summary(w, "2026-12-31").unmarked.length, 0);
  w = run({}, undefined, { ...m, pays_history: D.setPays(exempt.pays_history, true, W[4]) });
  assert.deepEqual(left(w), [0, 0, 0, 0, 10000, 10000]);
});
test("a demotion keeps old debts but they stop growing, and the missed count is wiped", () => {
  const low = { ...m, pays_history: D.setPays([], false, W[2]) };
  const w = run({ records: miss(0, 1) }, undefined, low);
  assert.deepEqual(left(w), [15000, 10000, 0, 0, 0, 0]); assert.equal(D.summary(w, "2026-12-31").streak, 0);
});
test("a payment made before a midweek demotion still counts as paid", () => {
  assert.equal(run({ payments: [pay(2, 10000)] }, undefined, { ...m, pays_history: D.setPays([], false, W[2]) })[2].status, "paid");
});
test("the dated history stays tidy", () => {
  let h = D.setPays([], true, null); assert.deepEqual(h, []);
  h = D.setPays(h, false, W[1]); h = D.setPays(h, true, W[3]);
  assert.deepEqual(h, [{ week: W[1], pays: false }, { week: W[3], pays: true }]);
  assert.deepEqual(D.setPays(h, false, W[3]), [{ week: W[1], pays: false }]);   // changed your mind
});
test("weeks nobody marked stay owed but do not grow", () => assert.deepEqual(left(run({})), Array(6).fill(10000)));
test("discipline survives a payment and ends when a Boyar clears it", () => {
  const rec = miss(0, 1, 2, 3), res = [{ member_id: "m", week_start: W[4] }];
  assert.equal(at(4, { records: rec, payments: [pay(4, 10000)] }).discipline, true);
  assert.equal(at(4, { records: rec, resolutions: res }).discipline, false);
  assert.equal(at(3, { records: rec, resolutions: res }).discipline, false);
});
test("a new amount leaves earlier weeks alone", () => {
  const w = run({ policies: [pol, { ...pol, effective_week: W[3], weekly_amount: 12000 }] });
  assert.deepEqual(left(w), [10000, 10000, 10000, 12000, 12000, 12000]);
});
test("members are charged only between joining and leaving", () => {
  const w = run({}, undefined, { id: "m", dues_from: "2026-12-09", dues_to: "2026-12-22" });
  assert.deepEqual(w.map((x) => x.week), [W[1], W[2], W[3]]);
});
test("one amount is spread oldest first", () => {
  const owed = at(2, { records: miss(0, 1) }).owed;
  assert.deepEqual(D.split(owed, 55000).map((p) => p.amount), [30000, 15000, 10000]);
  assert.deepEqual(D.split(owed, 32000).map((p) => p.amount), [30000, 2000]);
});
test("preview before marking", () => {
  assert.deepEqual(D.ifMissed(m, base({ records: miss(0), policies: [pol] }), "2026-12-09", W[1]),
    { from: W[2], streak: 2, discipline: false, debt: 15000, total: 55000 });
});
