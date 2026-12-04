// Supabase Edge Function "stripe-webhook": Stripe tells us a payment arrived, and we add the check.
// Deploy WITHOUT JWT verification: Stripe proves itself with its signature. Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET.
import Stripe from "npm:stripe@23.2.0";
import { earnsCheck } from "./core.js";
import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!);

Deno.serve(async (req) => {
  let event;
  try {
    event = await stripe.webhooks.constructEventAsync(await req.text(), req.headers.get("stripe-signature") ?? "", Deno.env.get("STRIPE_WEBHOOK_SECRET")!);
  } catch {
    return new Response("bad signature", { status: 400 });
  }
  if (earnsCheck(event)) {
    const s = event.data.object as Stripe.Checkout.Session;
    const { error } = await admin.rpc("check_grant", { p_session: s.id, p_user: s.client_reference_id, p_checks: 1, p_amount: s.amount_total ?? 0, p_currency: s.currency ?? "" });
    if (error) return new Response("try again", { status: 500 }); // Stripe repeats the message
  }
  return new Response("ok");
});
