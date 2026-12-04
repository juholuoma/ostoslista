// Create an account (e-mail + password) and its first household in one step, without sending any e-mail.
//
// POST { email, password, household? } -> { ok: true }   then the client signs in with the password.
// The address is NOT verified, so the account is marked app_metadata.email_unverified = true. Such accounts
// cannot claim pending e-mail invitations or be added by e-mail until the owner signs in once with an
// e-mailed code (see the confirm_email_via_otp() SQL function).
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

const MAX_SIGNUPS_PER_HOUR = 40; // global cap, so the open endpoint cannot be used to flood the project
const DEFAULT_ORDER = ["hedelmat", "leipa", "maito", "liha", "valmis", "pakaste", "kuiva", "juomat", "herkut", "koti", "muu"];
const clean = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const body = await req.json().catch(() => ({}));
  const email = clean(body.email, 254).toLowerCase();
  const password = String(body.password ?? "");
  const household = clean(body.household, 40) || "Meidän ruokakunta";

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.endsWith("@guest.ostoslista.invalid")) {
    return json({ error: "invalid_email" }, 400);
  }
  if (password.length < 8 || password.length > 72) return json({ error: "invalid_password" }, 400);

  const { data: recent } = await sb.rpc("signup_recent_count", { p_minutes: 60 });
  if ((recent ?? 0) >= MAX_SIGNUPS_PER_HOUR) return json({ error: "too_many_requests" }, 429);

  const created = await sb.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { email_unverified: true },
  });
  if (created.error || !created.data.user) {
    const taken = /already|exists|registered/i.test(created.error?.message ?? "") || (created.error as any)?.code === "email_exists";
    return json({ error: taken ? "email_taken" : "create_failed" }, taken ? 409 : 500);
  }
  const uid = created.data.user.id;

  const fail = async (hid?: string) => {
    if (hid) await sb.from("households").delete().eq("id", hid);
    await sb.auth.admin.deleteUser(uid);
    return json({ error: "create_failed" }, 500);
  };

  const hh = await sb.from("households").insert({ name: household }).select("id").single();
  if (hh.error || !hh.data) return fail();
  const hid = hh.data.id as string;

  const steps = await Promise.all([
    sb.from("members").insert({ household_id: hid, user_id: uid }),
    sb.from("lists").insert({ household_id: hid }),
    sb.from("layouts").insert({ household_id: hid, name: "Oletusjärjestys", categories: DEFAULT_ORDER }),
  ]);
  if (steps.some((s) => s.error)) return fail(hid);

  return json({ ok: true });
});
