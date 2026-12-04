# Scam check: how to open it

## Free launch (decided 4 Dec 2026): no Stripe needed

1. nelmiko.com is online (see NELMIKO-SETUP.md).
2. **Anthropic:** account at platform.claude.com, about $20 credit, monthly spending limit, one key.
3. **Supabase -> SQL Editor:** run `supabase/scam_checks.sql`.
4. **Supabase -> Edge Functions -> Secrets:** `ANTHROPIC_API_KEY`, `FREE_PER_PERSON` = `3`, `FREE_PER_DAY` = `100`.
   Never set `AI_PROVIDER` to `deepseek` for the public: real people's evidence may not go there.
5. **Supabase -> Edge Functions:** deploy `scam-check` with `index.ts`, `core.js` and `lookup.js`.
6. Run the test examples with Claude, then set `open: true` in `config.js` and remove `noindex` from `index.html`.

To stop the free checks at once, delete the secret `FREE_PER_DAY`. The steps below are for paid checks, later.

## Paid checks

The page is in test mode until all of this is done. In test mode nothing is sent or charged and the answer is always
the same example. `tests.html` checks the payment and credit rules; every line must say OK.

**Never paste a secret key into a chat, a file or the website.** They only go into Supabase -> Edge Functions -> Secrets.

1. **Decide the price.** Every check is paid (decided 4 Dec 2026). Team members and investors use promo codes, see below.
2. **Privacy policy and terms** are updated for the scam check with Anthropic (version 1.2). A lawyer must read them before
   anyone pays, above all the withdrawal wording and evidence about other people. Check the effective date when publishing.
3. **Anthropic:** create an account at platform.claude.com, add a little credit, set a monthly spending limit, create a key.
   Secret name: `ANTHROPIC_API_KEY`.
4. **Stripe:** create an account for Vallbruna SE, then a product "Scam check" with a one-time price.
   Secrets: `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`. Start with Stripe's test mode.
5. **Supabase:** run `supabase/scam_checks.sql` in the SQL Editor. Deploy the functions `scam-check`, `buy-check` and
   `stripe-webhook`. Turn off "Verify JWT" for `stripe-webhook` only.
6. **Stripe webhook:** point it to the `stripe-webhook` address, with the events `checkout.session.completed` and
   `checkout.session.async_payment_succeeded`. Secret: `STRIPE_WEBHOOK_SECRET`.
7. **Try it with about 30 real examples,** including honest messages from banks and shops. Count the wrong answers.
8. In `config.js` set `open: true` and the same price as in Stripe. Remove `noindex` from `index.html`.

## Looking up addresses

`lookup.js` finds web and email addresses, asks the official domain registry how old the domain is, and searches warnings:

- **France (AMF):** the official blacklist from data.gouv.fr, open licence, loaded automatically twice a day. The page names the source.
- **By hand:** `scams/warnings.json`. Add only an address that a regulator names on its own page, with the date and the link.
- **I-SCAN (IOSCO), worldwide warnings:** not connected. It needs an agreement signed by Vallbruna SE and an access key:
  https://www.iosco.org/i-scan/api-access/ . Read the terms on paid use, storing and showing the warnings first.

Some registries (.de, .eu, .lu, .at, .ch and others) don't publish the age this way. The page then says it couldn't find out.

## Promo codes

Create them in Stripe, not here: Product catalog -> Coupons -> New. Choose the discount, then add a promotion code.

- **Team and investors:** 100% off. Nobody needs a card. Each use still costs us the Claude request, so always set a usage
  limit and an end date, and limit the coupon to the "Scam check" product.
- **Use one code per group,** for example one for the team and one per investor. Then you see who tried it and can switch
  one off without touching the others.
- **Make free codes hard to guess,** for example `INVEST-7KQ4M2`. Never put one on the website.
- One code use gives one check. Someone who should test 5 times needs a code that allows 5 uses.

## Team test with DeepSeek (no Stripe, no Anthropic)

Only for our team, only with invented evidence. DeepSeek stores data in China and may train its AI on it, and our privacy
policy doesn't cover it. The public page can't reach this test.

1. Publish the website, so `nelmiko.com/scam-check/?team=1` exists. Everyone else still sees "Opening soon".
2. Supabase -> SQL Editor: run `supabase/scam_checks.sql`.
3. Supabase -> Edge Functions -> Secrets. Type them in yourself, never into a chat:
   - `AI_PROVIDER` = `deepseek`
   - `DEEPSEEK_API_KEY` = your key
   - `TEST_EMAILS` = the addresses that may test, separated by commas
4. Supabase -> Edge Functions -> Deploy a new function -> Via Editor. Name: `scam-check`. Put `index.ts` there and add a second
   file `core.js` and a third, `lookup.js`, all from `supabase/functions/scam-check/`.
5. Open `nelmiko.com/scam-check/?team=1`, sign in with a listed address and try it.

To switch to Claude later, change `AI_PROVIDER` to `claude` and add `ANTHROPIC_API_KEY`. The team page then stops working.
