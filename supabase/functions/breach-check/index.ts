// Supabase Edge Function "breach-check".
// Looks up the signed-in person's OWN, verified email address in Have I Been Pwned (HIBP).
// - The HIBP API key lives only in this function's secrets (HIBP_API_KEY). It never reaches the browser.
// - Nobody can check someone else's address: the email comes from the verified session, not from the request.
// - Results are returned to the browser and not stored anywhere on our side.
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", ...extra },
  });
}

type Breach = { name: string; domain: string; year: string; data: string[] };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Who is asking? Only a signed-in person with a confirmed email address.
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data, error } = await sb.auth.getUser();
  const user = data?.user;
  if (error || !user?.email || !user.email_confirmed_at) return json({ error: "unauthorized" }, 401);

  const key = Deno.env.get("HIBP_API_KEY");
  if (!key) return json({ error: "not_configured" }, 500);

  const email = user.email.trim().toLowerCase();
  const res = await fetch(
    "https://haveibeenpwned.com/api/v3/breachedaccount/" + encodeURIComponent(email) + "?truncateResponse=false",
    { headers: { "hibp-api-key": key, "user-agent": "Vallbruna-ExposureCheck" } },
  );

  if (res.status === 404) return json({ breaches: [] });          // not in any breach
  if (res.status === 429) {                                          // HIBP rate limit for our plan
    return json({ error: "busy" }, 429, { "Retry-After": res.headers.get("retry-after") ?? "60" });
  }
  if (!res.ok) return json({ error: "upstream", status: res.status }, 502);

  const list = await res.json();
  const breaches: Breach[] = (Array.isArray(list) ? list : [])
    .map((b: Record<string, unknown>) => ({
      name: String(b.Title || b.Name || ""),
      domain: String(b.Domain || ""),
      year: /^\d{4}/.test(String(b.BreachDate || "")) ? String(b.BreachDate).slice(0, 4) : "",
      data: Array.isArray(b.DataClasses) ? b.DataClasses.map(String) : [],
    }))
    .filter((b) => b.name);

  return json({ breaches });
});
