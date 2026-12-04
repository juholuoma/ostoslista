// Data layer. Two interchangeable adapters: Supabase (shared, multi-tenant) and a local demo.
import { DEFAULT_ORDER } from "./dict.js";

const ck = (r) => { if (r.error) throw r.error; return r.data; };
const nowIso = () => new Date().toISOString();
const HH_KEY = "householdId";

/* ----------------------------------------------------------------- Supabase */
export async function makeSupabase(cfg) {
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
  const sb = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  let hh = null, channel = null;

  const api = {
    demo: false,
    async user() { const { data } = await sb.auth.getSession(); return data.session?.user ?? null; },
    async sendCode(email) { ck(await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })); },
    async verify(email, token) {
      ck(await sb.auth.verifyOtp({ email, token, type: "email" }));
      // Koodilla kirjautuminen todistaa, että sähköpostilaatikko on käyttäjän: poistetaan "vahvistamaton"-merkintä.
      await sb.rpc("confirm_email_via_otp");
    },
    // Kirjautuminen kutsukoodilla ilman sähköpostia: edge function luo vierastunnuksen ja liittää sen ruokakuntaan.
    async guestSignIn(payload) {
      const res = await fetch(`${cfg.SUPABASE_URL}/functions/v1/join-with-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: cfg.SUPABASE_ANON_KEY },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "join_failed");
      ck(await sb.auth.verifyOtp({ token_hash: body.token_hash, type: "email" }));
    },
    joinWithCode(code, name) { return api.guestSignIn({ code, name }); },
    // Perinteinen sähköposti + salasana. Palauttaa true, jos istunto syntyi heti (sähköpostin vahvistus ei ole päällä).
    async signInPassword(email, password) { ck(await sb.auth.signInWithPassword({ email, password })); },
    // Luo tunnuksen ja ruokakunnan yhdellä kertaa ilman vahvistussähköpostia, ja kirjaa sisään.
    async signUp(email, password, household) {
      const res = await fetch(`${cfg.SUPABASE_URL}/functions/v1/sign-up`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: cfg.SUPABASE_ANON_KEY },
        body: JSON.stringify({ email, password, household }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "signup_failed");
      ck(await sb.auth.signInWithPassword({ email, password }));
    },
    async setPassword(password) { ck(await sb.auth.updateUser({ password })); },
    async signOut() { channel && sb.removeChannel(channel); channel = null; await sb.auth.signOut(); hh = null; },

    // Käyttäjällä voi olla useita ruokakuntia. Valittu ruokakunta muistetaan selaimessa (localStorage).
    async household() {
      // Jos joku on lisännyt tämän sähköpostin ruokakuntaan ennen ensimmäistä kirjautumista, liitytään nyt.
      const claimed = (await sb.rpc("claim_pending_memberships")).data || 0;
      const uid = (await sb.auth.getSession()).data.session?.user?.id;
      const ms = ck(await sb.from("members").select("household_id").eq("user_id", uid).order("created_at", { ascending: false }));
      if (!ms.length) { hh = null; return null; }
      const stored = localStorage.getItem(HH_KEY);
      // Uusi jäsenyys (juuri lisätty) valitaan heti, muuten pidetään aiemmin valittu.
      const id = claimed === 0 && ms.some((m) => m.household_id === stored) ? stored : ms[0].household_id;
      localStorage.setItem(HH_KEY, id);
      hh = ck(await sb.from("households").select("*").eq("id", id).limit(1))[0] ?? null;
      return hh;
    },
    async households() { return ck(await sb.from("households").select("id, name").order("created_at")); },
    async switchHousehold(id) { localStorage.setItem(HH_KEY, id); return api.household(); },
    async addMember(email) { ck(await sb.rpc("add_member", { p_household: hh.id, p_email: email })); },
    async pendingMembers() { return ck(await sb.from("pending_members").select("email").eq("household_id", hh.id).order("created_at")); },
    async removePending(email) { ck(await sb.from("pending_members").delete().eq("household_id", hh.id).eq("email", email)); },
    async createHousehold(name) { return api.switchHousehold(ck(await sb.rpc("create_household", { p_name: name }))); },
    async joinHousehold(code) { return api.switchHousehold(ck(await sb.rpc("join_household", { p_code: code }))); },
    async renameHousehold(name) { ck(await sb.from("households").update({ name }).eq("id", hh.id)); },
    async members() { return ck(await sb.rpc("household_members", { p_household: hh.id })); },
    // Poistaa jäsenen (tai itsen). rotate = vaihda samalla kutsukoodi; palauttaa päivitetyn ruokakunnan.
    async removeMember(userId, rotate = false) {
      ck(await sb.rpc("remove_member", { p_household: hh.id, p_user: userId, p_rotate_code: !!rotate }));
      if (rotate) hh = ck(await sb.from("households").select("*").eq("id", hh.id).limit(1))[0] ?? hh;
      return hh;
    },

    async load() {
      const q = () => sb.from("lists").select("*").eq("household_id", hh.id).eq("status", "active").limit(1);
      let list = ck(await q())[0];
      if (!list) {
        const ins = await sb.from("lists").insert({ household_id: hh.id }).select().single();
        list = ins.error ? ck(await q())[0] : ins.data; // lost a race with another member
      }
      const [items, memory, layouts, categories] = (await Promise.all([
        sb.from("items").select("*").eq("list_id", list.id).order("created_at"),
        sb.from("item_memory").select("*").eq("household_id", hh.id).order("times", { ascending: false }).limit(1500),
        sb.from("layouts").select("*").eq("household_id", hh.id).order("created_at"),
        sb.from("categories").select("*").eq("household_id", hh.id).order("created_at"),
      ])).map(ck);
      return { list, items, memory, layouts, categories };
    },
    // Tuoteryhmät: omat ryhmät (key "c_...") ja sisäänrakennettujen ryhmien muokkaukset / piilotukset.
    async saveCategory(c) {
      ck(await sb.from("categories").upsert({ household_id: hh.id, key: c.key, label: c.label, emoji: c.emoji, deleted: !!c.deleted }, { onConflict: "household_id,key" }));
    },
    async deleteCategory(c) {
      if (c.builtin) return api.saveCategory({ ...c, deleted: true }); // sisäänrakennettu ryhmä piilotetaan
      ck(await sb.from("categories").delete().eq("household_id", hh.id).eq("key", c.key));
    },
    async addItems(items) { ck(await sb.from("items").insert(items.map((i) => ({ ...i, household_id: hh.id })))); },
    async updateItem(id, patch) { ck(await sb.from("items").update(patch).eq("id", id)); },
    async deleteItem(id) { ck(await sb.from("items").delete().eq("id", id)); },
    async upsertMemory(rows) {
      ck(await sb.from("item_memory").upsert(rows.map((m) => ({ ...m, household_id: hh.id })), { onConflict: "household_id,name_key" }));
    },
    async deleteMemory(key) { ck(await sb.from("item_memory").delete().eq("household_id", hh.id).eq("name_key", key)); },
    async saveLayout(l) { ck(await sb.from("layouts").upsert({ id: l.id, household_id: hh.id, name: l.name, categories: l.categories })); },
    async deleteLayout(id) { ck(await sb.from("layouts").delete().eq("id", id)); },

    async updateList(id, patch) { ck(await sb.from("lists").update(patch).eq("id", id)); },
    async finishList({ listId, name, store, carryIds }) {
      ck(await sb.from("lists").update({ status: "archived", archived_at: nowIso(), name, store: store || null }).eq("id", listId));
      const list = ck(await sb.from("lists").insert({ household_id: hh.id }).select().single());
      if (carryIds.length) ck(await sb.from("items").update({ list_id: list.id }).in("id", carryIds));
      return list;
    },
    async history() {
      return ck(await sb.from("lists").select("*, items(*)").eq("household_id", hh.id).eq("status", "archived")
        .order("archived_at", { ascending: false }).limit(40));
    },
    subscribe(cb) {
      channel && sb.removeChannel(channel);
      channel = sb.channel("hh-" + hh.id);
      for (const table of ["items", "lists", "item_memory", "layouts", "categories"]) {
        channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `household_id=eq.${hh.id}` }, cb);
      }
      channel.subscribe();
    },
  };
  return api;
}

/* --------------------------------------------------------------- Local demo */
export function makeLocal() {
  const KEY = "ostoslista-demo-v1";
  let s = JSON.parse(localStorage.getItem(KEY) || "null");
  const fresh = () => ({
    hh: { id: "demo", name: "Demo-ruokakunta", invite_code: "demo", inbox_token: "0000000000000000" },
    lists: [{ id: crypto.randomUUID(), name: "Ostoslista", status: "active", created_at: nowIso(), archived_at: null }],
    items: [], memory: [], categories: [],
    layouts: [{ id: crypto.randomUUID(), name: "Oletusjärjestys", categories: [...DEFAULT_ORDER] }],
  });
  if (!s) s = fresh();
  const save = () => localStorage.setItem(KEY, JSON.stringify(s));
  const active = () => s.lists.find((l) => l.status === "active");
  const done = async (v) => { save(); return v; };

  return {
    demo: true,
    async user() { return { id: "demo", email: "demo" }; },
    async sendCode() {}, async verify() {}, async joinWithCode() {}, async signInPassword() {}, async signUp() { return true; }, async setPassword() {}, async signOut() { s = fresh(); save(); },
    async household() { return s.hh; },
    async households() { return [{ id: s.hh.id, name: s.hh.name }]; },
    async switchHousehold() { return s.hh; },
    async createHousehold() { return s.hh; }, async joinHousehold() { return s.hh; },
    async renameHousehold(name) { s.hh.name = name; return done(); },
    async addMember(email) { s.pending = [...(s.pending || []), { email: email.trim().toLowerCase() }]; return done(); },
    async pendingMembers() { return s.pending || []; },
    async removePending(email) { s.pending = (s.pending || []).filter((p) => p.email !== email); return done(); },
    async members() { return [{ user_id: "demo", email: "demo (tämä laite)", joined_at: s.lists[0]?.created_at }]; },
    async removeMember() { throw new Error("last member"); },
    async load() {
      return done({ list: active(), items: s.items.filter((i) => i.list_id === active().id),
        memory: s.memory, layouts: s.layouts, categories: s.categories || [] });
    },
    async saveCategory(c) {
      s.categories = s.categories || [];
      const i = s.categories.findIndex((x) => x.key === c.key);
      const row = { created_at: nowIso(), ...(i >= 0 ? s.categories[i] : {}), key: c.key, label: c.label, emoji: c.emoji, deleted: !!c.deleted };
      if (i >= 0) s.categories[i] = row; else s.categories.push(row);
      return done();
    },
    async deleteCategory(c) {
      if (c.builtin) return this.saveCategory({ ...c, deleted: true });
      s.categories = (s.categories || []).filter((x) => x.key !== c.key); return done();
    },
    async addItems(items) { s.items.push(...items.map((i) => ({ ...i, household_id: "demo" }))); return done(); },
    async updateItem(id, patch) { Object.assign(s.items.find((i) => i.id === id) || {}, patch); return done(); },
    async deleteItem(id) { s.items = s.items.filter((i) => i.id !== id); return done(); },
    async upsertMemory(rows) {
      for (const r of rows) {
        const i = s.memory.findIndex((m) => m.name_key === r.name_key);
        if (i >= 0) s.memory[i] = { ...s.memory[i], ...r }; else s.memory.push({ ...r });
      }
      return done();
    },
    async deleteMemory(key) { s.memory = s.memory.filter((m) => m.name_key !== key); return done(); },
    async saveLayout(l) {
      const i = s.layouts.findIndex((x) => x.id === l.id);
      if (i >= 0) s.layouts[i] = { ...s.layouts[i], ...l }; else s.layouts.push({ ...l });
      return done();
    },
    async deleteLayout(id) { s.layouts = s.layouts.filter((l) => l.id !== id); return done(); },
    async updateList(id, patch) { Object.assign(s.lists.find((l) => l.id === id) || {}, patch); return done(); },
    async finishList({ listId, name, store, carryIds }) {
      const old = s.lists.find((l) => l.id === listId);
      Object.assign(old, { status: "archived", archived_at: nowIso(), name, store: store || null });
      const list = { id: crypto.randomUUID(), name: "Ostoslista", status: "active", created_at: nowIso(), archived_at: null };
      s.lists.push(list);
      s.items.filter((i) => carryIds.includes(i.id)).forEach((i) => (i.list_id = list.id));
      return done(list);
    },
    async history() {
      return s.lists.filter((l) => l.status === "archived")
        .sort((a, b) => b.archived_at.localeCompare(a.archived_at))
        .map((l) => ({ ...l, items: s.items.filter((i) => i.list_id === l.id) }));
    },
    subscribe() {},
  };
}
