// Does this Stripe message mean one check is paid for? A 100% promo code makes the total 0, which also counts.
export function earnsCheck(event) {
  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") return false;
  const s = event.data.object;
  return s.mode === "payment" && s.status === "complete" && s.metadata?.product === "scam_check" && !!s.client_reference_id
    && (s.payment_status === "paid" || s.amount_total === 0);
}
