// Supabase Edge Function "buy-check": opens a Stripe payment page for one check.
// The price and the promo codes are set in Stripe, never by the browser. Secrets: STRIPE_SECRET_KEY, STRIPE_PRICE_ID.
import Stripe from "npm:stripe@23.2.0";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SITE = Deno.env.get("SITE_URL") ?? "https://nelmiko.com";
const CORS = { "Access-Control-Allow-Origin": new URL(SITE).origin, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Not allowed." }, 405);
  const { data } = await admin.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
  if (!data.user?.email_confirmed_at) return json({ error: "Please sign in again." }, 401);
  const body = await req.json().catch(() => null);
  const code = String(body?.code ?? "").trim();
  try {
    let promo;
    if (code) {
      // Stripe checks the code's end date, usage limit and any restrictions again when the person pays.
      if (/^[A-Za-z0-9_-]{3,40}$/.test(code)) promo = (await stripe.promotionCodes.list({ code, active: true, limit: 1 })).data[0];
      if (!promo) return json({ error: "This code isn't valid or has been used up." }, 400);
    }
    const s = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [{ price: Deno.env.get("STRIPE_PRICE_ID")!, quantity: 1 }],
      client_reference_id: data.user.id,
      customer_email: data.user.email,
      ...(promo ? { discounts: [{ promotion_code: promo.id }] } : {}),
      metadata: { product: "scam_check" },
      success_url: SITE + "/scam-check/?paid=1",
      cancel_url: SITE + "/scam-check/",
    });
    return json({ url: s.url });
  } catch (e) {
    console.error("checkout failed:", (e as Error)?.name);
    return json({ error: "The payment page didn't open. Nothing was charged. Please try again." }, 502);
  }
});
