// Supabase Edge Function "scam-check": one paid check for a signed-in person.
// The evidence goes to the AI provider for this one answer and is not stored by us.
// Free checks: FREE_PER_PERSON and FREE_PER_DAY (for everyone together), for example 3 and 100. Without them every check is paid.
// AI_PROVIDER = "claude" (default) for everyone. Secret: ANTHROPIC_API_KEY.
// AI_PROVIDER = "deepseek" for our team only, with invented evidence. Secrets: DEEPSEEK_API_KEY and TEST_EMAILS (comma-separated).
import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { buildDeepSeekRequest, buildRequest, problemWith, readAnswer, readDeepSeek } from "./core.js";
import { checkWithLookup, makeLookup } from "./lookup.js";

const SITE = Deno.env.get("SITE_URL") ?? "https://nelmiko.com";
const CORS = { "Access-Control-Allow-Origin": new URL(SITE).origin, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const TEAM = Deno.env.get("AI_PROVIDER") === "deepseek";
const FREE_EACH = Number(Deno.env.get("FREE_PER_PERSON")) || 0, FREE_ALL = Number(Deno.env.get("FREE_PER_DAY")) || 0;
const TEAM_EMAILS = (Deno.env.get("TEST_EMAILS") ?? "").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);

const look = makeLookup({ get: fetch, ownUrl: SITE + "/scams/warnings.json" });

async function ask(lib: any[], input: any, facts: any[]) {
  if (!TEAM) {
    const claude = new Anthropic({ timeout: 60_000, maxRetries: 1 });
    return readAnswer(await claude.beta.messages.create(buildRequest(lib, input, facts) as any) as any, lib);
  }
  const r = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + Deno.env.get("DEEPSEEK_API_KEY"), "Content-Type": "application/json" },
    body: JSON.stringify(buildDeepSeekRequest(lib, input, facts)),
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) throw new Error("DeepSeek " + r.status);
  return readDeepSeek(await r.json(), lib);
}

let library: any[] = [], loaded = 0;
async function getLibrary() {
  if (Date.now() - loaded > 10 * 60_000) {
    const r = await fetch(SITE + "/scams/library.json");
    if (r.ok) { library = await r.json(); loaded = Date.now(); }
  }
  if (!library.length) throw new Error("The scam library could not be loaded");
  return library;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Not allowed." }, 405);
  if (Number(req.headers.get("content-length") ?? 0) > 12_000_000) return json({ error: "Your files are too big together. The limit is 8 MB." }, 413);

  const { data } = await admin.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
  if (!data.user?.email_confirmed_at) return json({ error: "Please sign in again." }, 401);

  const input = await req.json().catch(() => null);
  const problem = problemWith(input);
  if (problem) return json({ error: problem }, 400);

  // Both sides must agree: the public page never reaches the team test, and the team page never reaches the public check.
  if (TEAM !== (input.team === true)) return json({ error: "The scam check isn't open yet." }, 403);
  if (TEAM) {
    if (!TEAM_EMAILS.includes(data.user.email!.toLowerCase())) return json({ error: "This test is only for the Nelmiko team." }, 403);
    if (input.files.some((f: any) => f.type === "application/pdf")) return json({ error: "The test can only read pictures, not PDF files." }, 400);
    await admin.rpc("check_grant", { p_session: "team_" + crypto.randomUUID(), p_user: data.user.id, p_checks: 1, p_amount: 0, p_currency: "test" });
  }

  // A paid check is used first, so nobody who paid is stopped by a free limit.
  const start = await admin.rpc("check_start", { p_user: data.user.id });
  if (start.error) return json({ error: "Something went wrong. Please try again." }, 500);
  let check = start.data;
  if (!check && !TEAM && FREE_EACH && FREE_ALL) {
    const free = await admin.rpc("check_start_free", { p_user: data.user.id, p_each: FREE_EACH, p_all: FREE_ALL });
    if (free.error) return json({ error: "Something went wrong. Please try again." }, 500);
    if (free.data.full) return json({ error: free.data.full === "you" ? "You have used your free checks for today. You can check again tomorrow." : "All free checks for today are used up. Please come back tomorrow. If you are being pressed to pay now, don't pay, and call your bank.", code: "free_full" }, 429);
    check = free.data.id;
  }
  if (!check) return json({ error: "You have no check left.", code: "no_credit" }, 402);

  try {
    const lib = await getLibrary();
    const result = await checkWithLookup(input, (facts: any[]) => ask(lib, input, facts), look);
    const saved = await admin.rpc("check_finish", { p_check: check, p_result: result });
    if (saved.error) throw saved.error;
    return json({ result });
  } catch (e) {
    // Never log the evidence: only the kind of error.
    console.error("check failed:", e instanceof Anthropic.APIError ? `Claude ${e.status}` : /^DeepSeek \d+$/.test((e as Error)?.message) ? (e as Error).message : (e as Error)?.name);
    await admin.rpc("check_fail", { p_check: check });
    return json({ error: "The check didn't work, and you haven't used it up. Please try again in a few minutes." }, 502);
  }
});
