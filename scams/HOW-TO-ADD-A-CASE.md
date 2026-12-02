# How to add a case to the scam library

The library has two parts:

- **Cases** (private): one row per documented scam in the Supabase table `scam_cases`.
  Set it up once by running `supabase/scam_library.sql` (Supabase -> SQL Editor -> New query -> Run).
- **Scam pages** (public): one page per scheme under `/scams/<scheme>/`, built from the reviewed cases.
  Copy `scams/fake-recruiter-booking-link/` as the template for a new page.

## Daily routine (about 1-2 hours)

1. **Find a source.** Only public, lawful ones:
   - Czech Republic: ČNB warnings, Czech police warnings, court decisions (rozhodnuti.justice.cz)
   - Germany: BaFin consumer warnings, Verbraucherzentrale phishing radar, rechtsprechung-im-internet.de
   - Austria: Watchlist Internet, FMA investor warnings, RIS court database
   - UK and international: FCA Warning List, Action Fraud, Europol, IOSCO I-SCAN
   - Reliable news investigations
2. **Send it to Claude** with the prompt below (paste the text, or the link plus the text).
3. **Check the draft against the source.** Is every step true? Is every private name gone?
4. **Save it** in Supabase -> Table Editor -> `scam_cases` -> Insert row. Status `reviewed`, your name in
   `reviewed_by`.
5. **When 10-15 cases share the same script**, ask Claude to write (or update) the public page for that
   scheme, in English, then German and Czech.

## The prompt to send Claude

> Turn this source into a Vallbruna scam case. Use our own words, never copy sentences. Remove every
> name and contact detail of private people (victims, witnesses, accused individuals). Keep the
> scammers' tools as indicators: websites, phone numbers, account numbers, wallets, profile links.
> Return the fields: scheme_slug, scam_type (investment_crypto / family_new_number / fake_recruiter /
> fake_bank_call / other), channels, pretends_to_be, script_steps, red_flags, requested_action,
> payment_method, amount_range, countries, languages, indicators (domains, phones, accounts, wallets,
> profiles), outcome, sources (title, url, type, date), source_date, and anything unclear in notes.
> Source: [paste here]

## Rules before anything is published

- Facts and patterns only. Never accuse a named person.
- Never present a real company that scammers impersonate as the scammer. It is a victim too.
- Every page lists its sources and its last update date, and has the right-of-reply link.
- A page shows "documented in N cases" only with N real, reviewed cases behind it.
- New pages stay hidden from search (`noindex`) and show the draft banner until they meet these rules.

## Making a page public

In the page's `<head>`, remove `<meta name="robots" content="noindex">`, delete the draft banner, set the
case count and sources, and add the page to `/scams/index.html`. Then commit and push.

Also add the new page to `sitemap.xml` in the website root.
