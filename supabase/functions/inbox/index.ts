// Inbound e-mail -> active shopping list.
//
// Point an inbound-email provider (e.g. Postmark "Inbound webhook") at:
//   https://<project-ref>.supabase.co/functions/v1/inbox?secret=<INBOX_SECRET>
// The household is identified by the recipient's local part:  <inbox_token>@your-inbound-domain
// Also accepts a plain JSON body { token, text, subject } for Zapier / Make / curl.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);
const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

function parseItems(subject: string, text: string): string[] {
  let lines = (text || "").split(/\r?\n/);
  const cut = lines.findIndex((l) =>
    /^--\s*$/.test(l) || /^(on .* wrote:|lähettäjä:|from:|-----original)/i.test(l.trim())
  );
  if (cut >= 0) lines = lines.slice(0, cut);
  lines = lines.filter((l) => !l.trim().startsWith(">"));
  const clean = (p: string) => p.replace(/^\s*(?:[-*•·]|\[[ xX]?\])\s*/, "").trim();
  let parts = lines.flatMap((l) => l.split(/[;,]/)).map(clean).filter(Boolean);
  if (!parts.length) {
    const s = (subject || "").replace(/^((re|fwd?|vs|vl)\s*:\s*)+/i, "");
    parts = s.split(/[;,]/).map(clean).filter(Boolean);
  }
  return parts.map((p) => p.slice(0, 80)).slice(0, 100);
}

function tokenFrom(body: any, url: URL): string | null {
  if (body.token) return String(body.token).toLowerCase();
  const q = url.searchParams.get("token");
  if (q) return q.toLowerCase();
  const cands: string[] = [
    body.OriginalRecipient,
    body.To,
    ...((body.ToFull || []).map((x: any) => x.Email)),
  ].filter(Boolean);
  for (const c of cands) {
    const m = String(c).toLowerCase().match(/([a-f0-9]{16})(?:\+[^@]*)?@/);
    if (m) return m[1];
  }
  return null;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (url.searchParams.get("secret") !== Deno.env.get("INBOX_SECRET")) {
    return new Response("forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("POST only", { status: 405 });

  const body = await req.json().catch(() => ({}));
  const token = tokenFrom(body, url);
  if (!token) return Response.json({ ok: false, error: "no recipient token" }, { status: 200 });

  const { data: hh } = await sb.from("households").select("id").eq("inbox_token", token).maybeSingle();
  if (!hh) return Response.json({ ok: false, error: "unknown inbox" }, { status: 200 });

  const names = parseItems(body.Subject ?? body.subject ?? "", body.TextBody ?? body.text ?? "");
  if (!names.length) return Response.json({ ok: true, added: 0 });

  let { data: list } = await sb.from("lists").select("id").eq("household_id", hh.id).eq("status", "active").maybeSingle();
  if (!list) {
    const ins = await sb.from("lists").insert({ household_id: hh.id }).select("id").single();
    list = ins.data;
    if (!list) {
      list = (await sb.from("lists").select("id").eq("household_id", hh.id).eq("status", "active").single()).data;
    }
  }

  const { data: existing } = await sb.from("items").select("name").eq("list_id", list!.id).eq("done", false);
  const have = new Set((existing ?? []).map((i) => nameKey(i.name)));
  const rows: any[] = [];
  const mem: any[] = [];
  for (const name of names) {
    const k = nameKey(name);
    if (have.has(k)) continue;
    have.add(k);
    rows.push({ list_id: list!.id, household_id: hh.id, name, source: "email" });
    mem.push({ household_id: hh.id, name_key: k, name, times: 1, last_used: new Date().toISOString() });
  }
  if (rows.length) {
    await sb.from("items").insert(rows);
    // Only create memory rows that don't exist yet (never overwrite emoji / category choices).
    await sb.from("item_memory").upsert(mem, { onConflict: "household_id,name_key", ignoreDuplicates: true });
  }
  return Response.json({ ok: true, added: rows.length });
});
