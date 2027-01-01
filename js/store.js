// Data access. Two versions with the same methods: Supabase (real) and Demo (browser only).
(function () {
  "use strict";
  const cfg = window.OBSHCHAK_CONFIG;
  const D = window.Dues;
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // ---------------- Supabase ----------------
  function supabaseStore() {
    const db = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
    const TABLES = {
      profiles: "id", members: "id", policies: "effective_week", payments: "id",
      week_records: "member_id,week_start", waivers: "id", resolutions: "member_id,week_start", discipline_log: "id", security_log: "id",
      green_lights: "member_id", member_photos: "member_id"
    };
    const run = async (query) => {
      const { data, error } = await query;
      if (error) throw error;
      return data;
    };
    // The API returns at most 1000 rows per request, so read in pages.
    async function all(table) {
      const out = [];
      for (;;) {
        let q = db.from(table).select(table === "member_photos" ? "member_id,updated_at" : "*");   // pictures load one by one
        for (const col of TABLES[table].split(",")) q = q.order(col);
        const page = await run(q.range(out.length, out.length + 999));
        out.push(...page);
        if (page.length < 1000) return out;
      }
    }
    // Updates that the access rules filter out change 0 rows without an error, so check for a row.
    const one = async (query) => {
      const rows = await run(query.select());
      if (!rows.length) throw new Error("Not saved. Your access may have changed; refresh the page.");
      return rows[0];
    };
    return {
      demo: false,
      onSignOut(fn) { db.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") fn(); }); },
      async me() {
        const { data } = await db.auth.getSession();
        if (!data.session) return null;
        const id = data.session.user.id;
        const rows = await run(db.from("profiles").select("*").eq("id", id));
        if (!rows.length) { await db.auth.signOut({ scope: "local" }); return null; }
        return rows[0];
      },
      signIn: (email, password) => run(db.auth.signInWithPassword({ email, password })),
      async signUp(name, email, password) {
        const data = await run(db.auth.signUp({ email, password, options: { data: { display_name: name } } }));
        if (!data.session) throw new Error("Account created, but Supabase still wants an email confirmation. Turn off “Confirm email” in Supabase (README step 3), or open the link in the email.");
      },
      signOut: () => db.auth.signOut({ scope: "local" }),
      async changePassword(password) {
        await run(db.auth.updateUser({ password }));
        await run(db.rpc("password_changed"));
      },
      async names() { return (await run(db.from("app_settings").select("app_name,faction")))[0]; },
      async saveNames(n) {
        const rows = await run(db.from("app_settings").update(n).eq("id", true).select("app_name"));
        if (!rows.length) throw new Error("Not saved. Only a Boyar can change this.");
      },
      // Uses a second, throwaway connection so the Boyar stays signed in as themselves.
      async addUser({ name, email, password, role, shooter }) {
        const other = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "obshchak-add-user" }
        });
        const made = await run(other.auth.signUp({ email, password, options: { data: { display_name: name } } }));
        if (!made.session) throw new Error("Supabase wants an email confirmation, so this account can't sign in yet. Turn off “Confirm email” in Supabase (README step 3).");
        await other.auth.signOut({ scope: "local" });
        try { await one(db.from("profiles").update({ role, shooter: !!shooter, must_change_password: true }).eq("id", made.user.id)); }
        catch (e) { throw new Error("The account was created but has no access yet. Close this and choose its access level in the list."); }
      },
      async load() {
        const names = Object.keys(TABLES);
        const lists = await Promise.all(names.map(all));
        const data = Object.fromEntries(names.map((n, i) => [n, lists[i]]));
        data.records = data.week_records; delete data.week_records;
        data.discipline = data.discipline_log; delete data.discipline_log;
        data.security = data.security_log; delete data.security_log;
        data.green = data.green_lights; delete data.green_lights;
        data.photos = data.member_photos; delete data.member_photos;
        return data;
      },
      addPayments: (list) => run(db.from("payments").insert(list)),
      voidPayment: (id, reason) => run(db.rpc("void_payment", { payment_id: id, reason })),
      addDiscipline: (d) => run(db.from("discipline_log").insert(d)),
      voidDiscipline: (id, reason) => run(db.rpc("void_discipline", { entry_id: id, reason })),
      saveRecord: (r) => one(db.from("week_records").upsert(r)),
      saveMember: ({ id, ...m }) => id ? one(db.from("members").update(m).eq("id", id)) : one(db.from("members").insert(m)),
      saveWaiver: ({ id, ...w }) => id ? one(db.from("waivers").update(w).eq("id", id)) : one(db.from("waivers").insert(w)),
      removeWaiver: (id) => one(db.from("waivers").delete().eq("id", id)),
      resolve: (r) => one(db.from("resolutions").upsert(r)),
      savePolicy: (p) => one(db.from("policies").upsert(p)),
      setCompromised: (id, value, reason) => run(db.rpc("set_compromised", { target: id, value, reason })),
      async photo(id) { const rows = await run(db.from("member_photos").select("image").eq("member_id", id)); return rows.length ? rows[0].image : null; },
      savePhoto: (id, image) => run(db.from("member_photos").upsert({ member_id: id, image })),
      removePhoto: (id) => run(db.from("member_photos").delete().eq("member_id", id)),
      greenLight: (id, notes, payout) => one(db.from("green_lights").upsert({ member_id: id, notes, payout })),
      callOff: (id) => one(db.from("green_lights").delete().eq("member_id", id)),
      targets: () => run(db.rpc("targets")),
      targetPhoto: (id) => run(db.rpc("target_photo", { target: id })),
      nicknames: () => run(db.rpc("restricted_nicknames")),
      setShooter: (id, shooter) => one(db.from("profiles").update({ shooter }).eq("id", id)),
      setRole: (id, role) => one(db.from("profiles").update({ role }).eq("id", id))
    };
  }

  // ---------------- Demo ----------------
  function demoStore() {
    const KEY = "obshchak-demo-v8";
    const uid = () => "d" + Math.random().toString(36).slice(2, 11);
    let role = null;

    function seed() {
      const now = D.today(), w0 = D.monday(now), wk = (n) => D.addDays(w0, -7 * n);
      const people = [
        ["Kopeyka", "Arkady Belov", "555-0142", "555-0911", "12 Popular Street, La Mesa", "Belov Auto Repair", "Owner", ["Car theft", "Chop shop"]],
        ["Lisa", "Larisa Sorokina", "555-0117", "555-0934", "Apt 4, Vespucci Canals", "Canal Bar", "Manager", ["Laundering", "Fraud"]],
        ["Baltika", "Matiss Ozols", "555-0163", "", "", "Elysian Docks", "Crane operator", ["Smuggling"]],
        ["Shaiba", "Denis Kravets", "555-0129", "", "Trailer 9, Sandy Shores", "Sandy Hardware", "Clerk", ["Burglary", "Lockpicking"]],
        ["Professor", "Gennady Lvovich Orlov", "555-0188", "555-0907", "31 Strawberry Avenue", "Orlov Pawn", "Owner", ["Forgery", "Fencing", "Fraud"]],
        ["Tikhiy", "Roman Vlasov", "555-0135", "", "", "", "", ["Debt collection"]],
        ["Marshrutka", "Oleg Danilenko", "555-0171", "555-0950", "", "Pillbox Taxi", "Driver", ["Getaway driving"]],
        ["Zima", "Vera Antonova", "555-0106", "", "2 Del Perro Pier", "Pier Arcade", "Accountant", []]
      ].map((p, i) => ({ id: "m" + i, nickname: p[0], full_name: p[1], phone: p[2], burner: p[3], address: p[4], business: p[5], job_rank: p[6], specialties: p[7], notes: "", pays_history: [], dues_from: wk(7), dues_to: null, created_at: now }));
      const data = {
        names: { app_name: "Obshchak", faction: "Bay City Brigade" },
        profiles: [
          { id: "boyar", display_name: "Demo Boyar", role: "boyar" },
          { id: "collector", display_name: "Demo Collector", role: "collector" },
          { id: "shooter", display_name: "Demo Shooter", role: "shooter" },
          { id: "newguy", display_name: "New Collector", role: "pending" }],
        members: people, payments: [], records: [], waivers: [], resolutions: [], discipline: [], security: [], green: [{ member_id: "m5", notes: "Make it quiet. Not near the garage.", payout: 75000, updated_by: "boyar", updated_at: new Date().toISOString() }], photos: [],
        policies: [{ effective_week: "2020-01-06", weekly_amount: 10000, second_pct: 50, third_pct: 100, discipline_after: 4 }]
      };
      [["Vorobey", "Timur Galiev", "555-0154", ["Lookout"]], ["Kopchik", "Yegor Sidorov", "555-0178", ["Car theft"]]].forEach((p, i) =>
        people.push({ id: "x" + i, nickname: p[0], full_name: p[1], phone: p[2], burner: "", address: "", business: "", job_rank: "", specialties: p[3], notes: "", pays_history: D.setPays([], false, null), dues_from: wk(7), dues_to: null, created_at: now }));
      const missed = { m1: [1], m3: [2, 1], m5: [4, 3, 2, 1], m0: [5] };
      const reasons = ["Said business was slow", "Did not pick up", "Out of town", "Says he already paid somebody"];
      people.filter((m) => !m.pays_history.length).forEach((m, i) => {
        for (let n = 7; n >= 0; n--) {
          const week = wk(n);
          if (m.id === "m6" && n <= 1) continue;           // waived
          if (m.id === "m4" && n === 2) continue;          // nobody marked this one
          if ((missed[m.id] || []).includes(n)) {
            data.records.push({ member_id: m.id, week_start: week, missed: true, contacted: n % 3 !== 0, contacted_on: D.addDays(week, 5), contact_method: "Phone", reason: reasons[(i + n) % 4], promised_on: null, notes: "", updated_by: "collector" });
            continue;
          }
          if (n === 0 && i % 4 !== 0) continue;
                    let on = D.addDays(week, (i * 2 + n) % 6); if (on > now) on = now;
          data.payments.push({ id: uid(), member_id: m.id, week_start: week, paid_on: on, amount: 10000, notes: "", recorded_by: n % 2 ? "collector" : "boyar", created_at: new Date(Date.now() - n * 7 * 864e5).toISOString(), voided_at: null });
        }
      });
      data.payments.push({ id: uid(), member_id: "m0", week_start: wk(5), paid_on: D.addDays(wk(4), 2), amount: 15000, notes: "Paid with the increase", recorded_by: "collector", created_at: new Date(Date.now() - 28 * 864e5).toISOString(), voided_at: null });
      data.waivers.push({ id: uid(), member_id: "m6", start_date: wk(1), end_date: D.addDays(wk(-1), 6), reason: "Laid up in hospital", updated_by: "boyar" });
      data.records.push({ member_id: "m1", week_start: w0, missed: false, contacted: true, contacted_on: now, contact_method: "Phone", reason: "Waiting on a buyer", promised_on: D.sunday(w0), notes: "", updated_by: "collector" });
      const log = (member_id, action, days, by, notes) => data.discipline.push({ id: uid(), member_id, action, taken_on: D.addDays(now, -days), taken_by: by, notes, recorded_by: by, created_at: new Date(Date.now() - days * 864e5).toISOString(), voided_at: null });
      log("m0", "Verbal warning", 31, "collector", "First miss. Paid the week after.");
      log("m5", "Verbal warning", 16, "collector", "Told him at the garage");
      log("m5", "Property taken", 4, "boyar", "Car held until he settles");
      return data;
    }

    let data;
    try { data = JSON.parse(sessionStorage.getItem(KEY)); } catch (e) { /* storage is optional here */ }
    if (!data) data = seed();
    const save = async () => { try { sessionStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* as above */ } };
    const put = (list, row, same) => {
      const i = list.findIndex(same);
      if (i < 0) list.push(row); else list[i] = { ...list[i], ...row };
      return save();
    };
    const drop = (name, test) => { data[name] = data[name].filter((x) => !test(x)); return save(); };
    const pair = (r) => (x) => x.member_id === r.member_id && x.week_start === r.week_start;
    return {
      demo: true,
      onSignOut() {},
      async me() { return role ? clone(data.profiles.find((p) => p.id === role)) : null; },
      async signIn(which) { role = which; },
      async signUp() {},
      async signOut() { role = null; },
      async changePassword() {},
      async names() { return clone(data.names); },
      async saveNames(n) { data.names = n; return save(); },
      addUser: ({ name, role: r, shooter }) => put(data.profiles, { id: uid(), display_name: name, role: r, shooter: !!shooter, must_change_password: true }, () => false),
      async load() {
        const d = clone(data);
        d.photos = d.photos.map(({ image, ...x }) => x);
        if (role !== "boyar") d.green = [];
        return d;
      },
      async photo(id) { const p = data.photos.find((x) => x.member_id === id); return p ? p.image : null; },
      savePhoto: (id, image) => put(data.photos, { member_id: id, image, updated_at: new Date().toISOString() }, (x) => x.member_id === id),
      removePhoto: (id) => drop("photos", (x) => x.member_id === id),
      greenLight: (id, notes, payout) => put(data.green, { member_id: id, notes, payout, updated_by: role, updated_at: new Date().toISOString() }, (x) => x.member_id === id),
      callOff: (id) => drop("green", (x) => x.member_id === id),
      targets: async () => data.green.map((g) => {
        const m = data.members.find((x) => x.id === g.member_id), p = data.photos.find((x) => x.member_id === g.member_id);
        return clone({ id: m.id, nickname: m.nickname, full_name: m.full_name, phone: m.phone, burner: m.burner, address: m.address, business: m.business, job_rank: m.job_rank, specialties: m.specialties, notes: m.notes, orders: g.notes, payout: g.payout || null, photo_at: p ? p.updated_at : null });
      }),
      async targetPhoto(id) { return this.photo(id); },
      addPayments(list) {
        for (const p of list) data.payments.push({ ...p, id: uid(), recorded_by: role, created_at: new Date().toISOString(), voided_at: null });
        return save();
      },
      voidPayment: (id, reason) => put(data.payments, { voided_at: new Date().toISOString(), voided_by: role, void_reason: reason }, (x) => x.id === id),
      addDiscipline: (d) => put(data.discipline, { ...d, id: uid(), recorded_by: role, created_at: new Date().toISOString(), voided_at: null }, () => false),
      voidDiscipline: (id, reason) => put(data.discipline, { voided_at: new Date().toISOString(), voided_by: role, void_reason: reason }, (x) => x.id === id),
      saveRecord: (r) => put(data.records, { ...r, updated_by: role }, pair(r)),
      saveMember: async (m) => {
        if (data.members.some((x) => x.id !== m.id && x.nickname.toLowerCase() === m.nickname.toLowerCase())) throw { code: "23505" };
        return put(data.members, { ...m, id: m.id || uid() }, (x) => x.id === m.id);
      },
      saveWaiver: (w) => put(data.waivers, { ...w, id: w.id || uid(), updated_by: role }, (x) => x.id === w.id),
      removeWaiver: (id) => drop("waivers", (x) => x.id === id),
      resolve: (r) => put(data.resolutions, { ...r, updated_by: role }, pair(r)),
      savePolicy: (p) => put(data.policies, p, (x) => x.effective_week === p.effective_week),
      async setCompromised(id, value, notes) {
        const active = data.profiles.filter((x) => x.role === "boyar" && !x.compromised && x.id !== id);
        if (value && !active.length) throw new Error("There must be at least one Boyar with full access.");
        data.profiles.find((x) => x.id === id).compromised = value;
        data.security.push({ id: uid(), profile_id: id, compromised: value, notes, recorded_by: role, created_at: new Date().toISOString() });
        return save();
      },
      nicknames: async () => data.members.map((m) => m.nickname).sort(),
      async setShooter(id, shooter) { data.profiles.find((x) => x.id === id).shooter = shooter; return save(); },
      async setRole(id, r) {
        const p = data.profiles.find((x) => x.id === id);
        if (p.role === "boyar" && r !== "boyar" && data.profiles.filter((x) => x.role === "boyar").length < 2) throw new Error("There must be at least one Boyar.");
        p.role = r; return save();
      }
    };
  }

  window.Store = cfg.supabaseUrl && cfg.supabaseKey ? supabaseStore() : demoStore();
})();
