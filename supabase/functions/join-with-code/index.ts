// Sign in without e-mail: either join a household with its invite code, or create a new household.
//
// POST { action: "join",   code, name? }        -> { email, token_hash }
// POST { action: "create", household?, name? }  -> { email, token_hash }
// (no action = "join", kept for older clients)
// The client then calls supabase.auth.verifyOtp({ token_hash, type: "email" }) to get a session.
// A guest account (synthetic e-mail) is created for the person. The invite code is a shared secret:
// anyone who knows it can join, same as with the invite link.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const GUEST_DOMAIN = "guest.ostoslista.invalid";
const MAX_GUESTS_PER_HOUSEHOLD = 30;
const MAX_NEW_GUESTS_PER_HOUR = 40; // global cap, so the open endpoint cannot be used to flood the project
const DEFAULT_ORDER = ["hedelmat", "leipa", "maito", "liha", "valmis", "pakaste", "kuiva", "juomat", "herkut", "koti", "muu"];

const clean = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

async function createGuest(name: string) {
  const email = `guest-${crypto.randomUUID()}@${GUEST_DOMAIN}`;
  const created = await sb.auth.admin.createUser({ email, email_confirm: true, user_metadata: { guest: true, name } });
  if (created.error || !created.data.user) return null;
  return { uid: created.data.user.id, email };
}

async function sessionFor(email: string) {
  const link = await sb.auth.admin.generateLink({ type: "magiclink", email });
  return link.error ? null : link.data?.properties?.hashed_token ?? null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const body = await req.json().catch(() => ({}));
  const action = body.action === "create" ? "create" : "join";
  const name = clean(body.name, 40);

  const { data: recent } = await sb.rpc("guest_recent_count", { p_minutes: 60 });
  if ((recent ?? 0) >= MAX_NEW_GUESTS_PER_HOUR) return json({ error: "too_many_requests" }, 429);

  /* ----------------------------------------------------------- create a household */
  if (action === "create") {
    const hhName = clean(body.household, 40) || "Meidän ruokakunta";
    const guest = await createGuest(name);
    if (!guest) return json({ error: "create_failed" }, 500);

    const rollback = async () => { await sb.auth.admin.deleteUser(guest.uid); };
    const hh = await sb.from("households").insert({ name: hhName }).select("id").single();
    if (hh.error || !hh.data) { await rollback(); return json({ error: "create_failed" }, 500); }
    const hid = hh.data.id as string;

    const steps = await Promise.all([
      sb.from("members").insert({ household_id: hid, user_id: guest.uid }),
      sb.from("lists").insert({ household_id: hid }),
      sb.from("layouts").insert({ household_id: hid, name: "Oletusjärjestys", categories: DEFAULT_ORDER }),
    ]);
    if (steps.some((s) => s.error)) {
      await sb.from("households").delete().eq("id", hid);
      await rollback();
      return json({ error: "create_failed" }, 500);
    }
    const token_hash = await sessionFor(guest.email);
    if (!token_hash) return json({ error: "link_failed" }, 500);
    return json({ email: guest.email, token_hash });
  }

  /* ------------------------------------------------------- join with invite code */
  const code = clean(body.code, 40).toLowerCase();
  const invalid = async () => { await sleep(500); return json({ error: "invalid_code" }, 400); };
  if (!/^[a-z0-9]{4,32}$/.test(code)) return invalid();

  const { data: hh } = await sb.from("households").select("id").eq("invite_code", code).maybeSingle();
  if (!hh) return invalid();

  const { data: guests } = await sb.rpc("guest_member_count", { p_household: hh.id });
  if ((guests ?? 0) >= MAX_GUESTS_PER_HOUSEHOLD) return json({ error: "too_many_guests" }, 429);

  const guest = await createGuest(name);
  if (!guest) return json({ error: "create_failed" }, 500);

  const ins = await sb.from("members").insert({ household_id: hh.id, user_id: guest.uid });
  if (ins.error) {
    await sb.auth.admin.deleteUser(guest.uid);
    return json({ error: "join_failed" }, 500);
  }
  const token_hash = await sessionFor(guest.email);
  if (!token_hash) return json({ error: "link_failed" }, 500);
  return json({ email: guest.email, token_hash });
});
