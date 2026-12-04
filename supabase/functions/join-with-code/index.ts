// Sign in without e-mail by joining a household with its invite code.
//
// POST { code, name? } -> { email, token_hash }
// The client then calls supabase.auth.verifyOtp({ token_hash, type: "email" }) to get a session.
// A guest account (synthetic e-mail) is created for the person and added to the household that owns
// the invite code. The invite code is a shared secret: anyone who knows it can join, same as the invite link.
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

const clean = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const body = await req.json().catch(() => ({}));
  const code = clean(body.code, 40).toLowerCase();
  const name = clean(body.name, 40);

  const invalid = async () => { await sleep(500); return json({ error: "invalid_code" }, 400); };
  if (!/^[a-z0-9]{4,32}$/.test(code)) return invalid();

  const { data: recent } = await sb.rpc("guest_recent_count", { p_minutes: 60 });
  if ((recent ?? 0) >= MAX_NEW_GUESTS_PER_HOUR) return json({ error: "too_many_requests" }, 429);

  const { data: hh } = await sb.from("households").select("id").eq("invite_code", code).maybeSingle();
  if (!hh) return invalid();

  const { data: guests } = await sb.rpc("guest_member_count", { p_household: hh.id });
  if ((guests ?? 0) >= MAX_GUESTS_PER_HOUSEHOLD) return json({ error: "too_many_guests" }, 429);

  const email = `guest-${crypto.randomUUID()}@${GUEST_DOMAIN}`;
  const created = await sb.auth.admin.createUser({ email, email_confirm: true, user_metadata: { guest: true, name } });
  if (created.error || !created.data.user) return json({ error: "create_failed" }, 500);
  const uid = created.data.user.id;

  const ins = await sb.from("members").insert({ household_id: hh.id, user_id: uid });
  if (ins.error) {
    await sb.auth.admin.deleteUser(uid);
    return json({ error: "join_failed" }, 500);
  }

  const link = await sb.auth.admin.generateLink({ type: "magiclink", email });
  const token_hash = link.data?.properties?.hashed_token;
  if (link.error || !token_hash) return json({ error: "link_failed" }, 500);

  return json({ email, token_hash });
});
