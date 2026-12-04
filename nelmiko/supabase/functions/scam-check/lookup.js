// Looks up the web and email addresses in the evidence: how old is the domain, and has a financial regulator warned about it?
// Only the domain goes to its official registry. The warning lists are downloaded and searched here, so nobody learns what we look for.
export const AMF = "https://www.data.gouv.fr/fr/datasets/r/d2d9df6d-1cd2-41a8-96f5-684cb3057ecb"; // Open licence (Licence Ouverte 2.0), updated daily
const AMF_PAGE = "https://www.data.gouv.fr/fr/datasets/listes-noires-des-entites-non-autorisees-a-proposer-des-produits-ou-services-financiers-en-france/";
const REGISTRIES = "https://data.iana.org/rdap/dns.json";
const DAY = 86_400_000, MAX = 4;
export const YOUNG = 180; // days

// Anyone can get an address here, so the age says nothing, and a warning about one page or mailbox says nothing about the rest.
const SHARED = new Set(`gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com ymail.com icloud.com me.com aol.com gmx.de gmx.net gmx.at gmx.ch web.de t-online.de
freenet.de mail.com mail.ru proton.me protonmail.com tutanota.com zoho.com seznam.cz email.cz post.cz centrum.cz atlas.cz volny.cz orange.fr wanadoo.fr free.fr laposte.net sfr.fr
google.com forms.gle goo.gl web.app firebaseapp.com github.io github.com gitlab.io pages.dev workers.dev netlify.app vercel.app herokuapp.com wixsite.com wix.com weebly.com wordpress.com
blogspot.com squarespace.com webflow.io notion.site carrd.co godaddysites.com myshopify.com calendly.com formaloo.co typeform.com jotform.com linktr.ee bit.ly tinyurl.com t.co cutt.ly rebrand.ly
facebook.com fb.com instagram.com linkedin.com x.com twitter.com tiktok.com youtube.com telegram.org t.me whatsapp.com wa.me discord.com discord.gg signal.org
dropbox.com sharepoint.com onedrive.com 1drv.ms wetransfer.com docusign.com docusign.net amazonaws.com azurewebsites.net cloudfront.net medium.com substack.com apple.com microsoft.com`.split(/\s+/));

const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,24}|xn--[a-z0-9-]{2,59})$/;
// "shop.example.co.uk" -> "example.co.uk"
function mainDomain(host) {
  const p = host.split("."), two = p.at(-1).length === 2 && /^(co|com|org|net|gov|ac|edu|gob|or|ne)$/.test(p.at(-2));
  return p.slice(two ? -3 : -2).join(".");
}

// One address as typed -> { address, host, path, email, domain, shared }, or null.
export function parseAddress(raw) {
  let s = String(raw).trim().replace(/[[({]\s*(\.|dot)\s*[\])}]/gi, ".").replace(/^hxxp/i, "http").replace(/[.,;:!?'"”“»>)\]]+$/, "").replace(/^mailto:/i, "");
  const at = /^([^\s@/:]+)@([^\s@/:]+)$/.exec(s);
  let host, path = "", email = null;
  try {
    const u = new URL(at ? "http://" + at[2] : /^https?:\/\//i.test(s) ? s : "http://" + s);
    host = u.hostname.replace(/\.$/, "").replace(/^www\./, ""); // also turns foreign letters into their technical form
    if (!at) path = (u.pathname + u.search).replace(/\/+$/, "").toLowerCase();
  } catch { return null; }
  if (!HOST.test(host)) return null;
  if (at) email = at[1].toLowerCase() + "@" + host;
  const domain = mainDomain(host);
  return { address: email || host, host, path, email, domain, shared: SHARED.has(domain) || SHARED.has(host) };
}

// Every web or email address in a text, without repeats.
export function findAddresses(text) {
  const t = String(text).replace(/[[({]\s*(\.|dot)\s*[\])}]/gi, "."), out = new Map();
  const files = /\.(pdf|jpe?g|png|docx?|xlsx?|pptx?|txt|html?|heic|webp|mp[34])$/i;
  for (const [m] of t.matchAll(/(?:h(?:tt|xx)ps?:\/\/|mailto:)?[\p{L}\p{N}][\p{L}\p{N}._%+@-]*\.[\p{L}][\p{L}\p{N}-]+(?:\/[^\s<>"]*)?/giu)) {
    const a = parseAddress(m);
    // "end of sentence.Next one" looks like an address. Real ones are written in small or in capital letters, not like this.
    if (!a || files.test(m) || (!/[@/]|www/i.test(m) && /\.\p{Lu}\p{Ll}/u.test(m))) continue;
    if (!out.has(a.address + a.path)) out.set(a.address + a.path, a);
  }
  return [...out.values()];
}

// The French list: name;category;date
export function readAmf(csv) {
  return csv.replace(/^﻿/, "").split(/\r?\n/).slice(1).map(line => {
    const [name, category, date] = line.split(";").map(x => (x || "").replace(/^"|"$/g, "").trim());
    const a = name && parseAddress(name);
    return a && { ...a, date, authority: "the French financial regulator (AMF)", url: AMF_PAGE, impersonation: /^usurpation/i.test(category) };
  }).filter(Boolean);
}
// Warnings we entered by hand from a regulator's own page.
export const readOwn = list => list.map(w => ({ ...parseAddress(w.address), date: w.date, authority: w.authority, url: w.url, impersonation: w.impersonation === true }));

// "exact": the regulator named this address. "related": it named another address or page of the same domain.
export function findWarning(a, warnings) {
  let related = null;
  for (const w of warnings) {
    if (w.domain !== a.domain) continue;
    const under = a.host === w.host || a.host.endsWith("." + w.host);
    const exact = w.email ? w.email === a.email
      : w.path ? a.host === w.host && !a.email && (a.path === w.path || a.path.startsWith(w.path + "/"))
      : under && !(w.shared && w.host === w.domain);
    const found = { authority: w.authority, date: w.date, url: w.url, impersonation: w.impersonation, exact };
    if (exact) return found;
    if (!a.shared && !related) related = found;
  }
  return related;
}

// get: like fetch. Anything that can't be reached is "unknown", never "fine".
export function makeLookup({ get, ownUrl, amfUrl = AMF, now = () => Date.now() }) {
  const kept = {};
  const keep = async (name, hours, load) => {
    const k = kept[name];
    if (k && now() - k.at < hours * DAY / 24) return k.value;
    try { const value = await load(); kept[name] = { at: now(), value }; return value; }
    catch { return k ? k.value : null; } // an older copy is better than none
  };
  // A short hiccup must not hide an important fact, so everything is tried twice. "Not found" is an answer.
  const load = async (url, ms, again = true) => {
    let r = null;
    try { r = await get(url, { signal: AbortSignal.timeout(ms), headers: { Accept: "application/rdap+json, application/json, text/csv, */*" } }); } catch { /* try again below */ }
    if (r?.ok) return r;
    if (again && r?.status !== 404) return load(url, ms, false);
    throw new Error("Not reachable");
  };

  async function registered(domain) {
    const list = await keep("registries", 24, async () => (await (await load(REGISTRIES, 6000)).json()).services);
    const base = list && list.find(s => s[0].includes(domain.split(".").at(-1)))?.[1].find(u => u.startsWith("https://"));
    if (!base) return null;
    try {
      const d = await (await load(base.replace(/\/?$/, "/") + "domain/" + domain, 6000)).json();
      const t = Date.parse(d.events?.find(e => e.eventAction === "registration")?.eventDate);
      return t > 0 && t <= now() + DAY ? t : null;
    } catch { return null; }
  }

  return async function look(text, skip = []) {
    const seen = new Set(skip.map(x => x.address)), all = findAddresses(text).filter(a => !seen.has(a.address));
    if (!all.length) return [];
    const amf = await keep("amf", 12, async () => { const l = readAmf(await (await load(amfUrl, 10000)).text()); if (l.length < 1000) throw new Error("Not the list"); return l; });
    const own = await keep("own", 1, async () => readOwn(await (await load(ownUrl, 6000)).json()));
    const warnings = [...(own || []), ...(amf || [])];
    // Addresses with a warning come first, so a long text full of links can't hide them.
    const rows = all.map(a => ({ a, warning: findWarning(a, warnings) })).sort((x, y) => !!y.warning - !!x.warning || x.a.shared - y.a.shared);
    const ages = {}, out = [], done = new Set();
    for (const { a, warning } of rows) {
      if (done.has(a.address) || out.length === MAX) continue;
      done.add(a.address);
      if (!a.shared) ages[a.domain] ??= registered(a.domain);
      out.push({ a, warning });
    }
    return Promise.all(out.map(async ({ a, warning }) => {
      const t = a.shared ? null : await ages[a.domain];
      return { address: a.address, domain: a.domain, shared: a.shared, registered: t ? new Date(t).toISOString().slice(0, 10) : null, days: t ? Math.max(0, Math.floor((now() - t) / DAY)) : null, warning, searched: !!amf };
    }));
  };
}

export const notable = f => !!f.warning || (f.days != null && f.days < YOUNG);

// The same facts in words, for the AI.
export function factsForAi(facts) {
  return facts.map(f => {
    const w = f.warning;
    const age = f.shared ? "a service where anyone can get an address, so its age says nothing" : f.registered ? `domain ${f.domain} registered on ${f.registered}, ${f.days} days ago` : "age of the domain unknown";
    const warn = !w ? (f.searched ? "not on the warning lists we can search, which covers only a few" : "warning lists could not be searched")
      : `${w.exact ? "OFFICIAL WARNING about this address" : "official warning about another address of the same domain"} by ${w.authority}, dated ${w.date}, reason: ${w.impersonation ? "pretends to be another, real organisation" : "offers financial services without permission"}`;
    return `- ${f.address}: ${age}; ${warn}`;
  }).join("\n");
}

// One check. ask(facts) gets an answer from the AI. Addresses that are only visible in pictures are read by the AI,
// looked up afterwards, and if that shows something important, the AI judges again with it.
export async function checkWithLookup(input, ask, look, now = () => Date.now()) {
  const start = now(), safe = (t, skip) => look(t, skip).catch(() => []);
  let facts = await safe(input.text);
  let { addresses, ...result } = await ask(facts);
  if (input.files.length && addresses.length) {
    const more = await safe(addresses.join(" "), facts);
    facts = [...facts, ...more];
    if (more.some(notable) && now() - start < 60_000) {
      try { ({ addresses, ...result } = await ask(facts)); } catch { /* the first answer still counts, and the page shows the facts */ }
    }
  }
  return { ...result, lookups: facts };
}
