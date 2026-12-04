import { CHECK } from "./config.js";
import { localAiBackend, realBackend, testBackend } from "./backend.js";

const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const cfg = window.VB_CONFIG || {};
const ready = cfg.supabaseUrl && window.supabase, params = new URLSearchParams(location.search);
const team = !!ready && params.has("team"), real = !team && CHECK.open && (CHECK.free || CHECK.price) && ready;
const api = team || real ? realBackend(cfg, team) : (local && await localAiBackend()) || (local || params.has("test") ? testBackend(CHECK.free) : null);
const free = CHECK.free && !team;
const price = real ? CHECK.price : "a test price";
const app = document.getElementById("app"), status = document.getElementById("status");
const MB = 1048576;
let pending = "", files = [], draft = "", last = null;

// Everything from outside is added as text, never as HTML.
function h(tag, props, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === "class") n.className = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, ""); else if (v !== false && v != null) n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter(k => k != null && k !== false));
  return n;
}
const card = (title, ...kids) => h("section", { class: "card" }, title && h("h2", null, title), ...kids);
const list = (items, tag = "ul") => h(tag, null, items.map(x => h("li", null, x)));
function say(text, bad) { status.textContent = text || ""; status.className = "status" + (text ? " on" : "") + (bad ? " bad" : ""); }
function words(e) {
  const m = String(e && e.message || "");
  if (/rate|seconds|too many/i.test(m)) return "Please wait a minute before asking for another code.";
  if (/expired|invalid|token/i.test(m)) return "That code is wrong or has expired.";
  return m || "Something went wrong. Please try again.";
}
async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  say("");
  try { await fn(); } catch (e) { say(words(e), true); } finally { if (btn) btn.disabled = false; }
}

function signIn() {
  const email = h("input", { id: "email", type: "email", autocomplete: "email", required: true, value: pending });
  return h("form", { class: "card", onsubmit: e => { e.preventDefault(); busy(e.submitter, async () => {
    pending = email.value.trim().toLowerCase(); await api.sendCode(pending); app.replaceChildren(code()); document.getElementById("code").focus();
  }); } }, h("h2", null, "Create your account or sign in"), h("p", null, "We send a code to your email. You don't need a password."),
    h("div", { class: "field" }, h("label", { for: "email" }, "Your email"), email), h("button", { class: "btn primary" }, "Send me a code"));
}
function code() {
  const c = h("input", { id: "code", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "10", required: true });
  return h("form", { class: "card", onsubmit: e => { e.preventDefault(); busy(e.submitter, async () => { await api.verify(pending, c.value.replace(/\s/g, "")); await home(); }); } },
    h("h2", null, "Type the code"), h("p", null, api.test ? "Test version: no email is sent. Type any 6 digits." : "We sent it to " + pending + "."),
    h("div", { class: "field" }, h("label", { for: "code" }, "Code"), c),
    h("div", { class: "actions" }, h("button", { class: "btn primary" }, "Continue"), h("button", { type: "button", class: "btn", onclick: () => app.replaceChildren(signIn()) }, "Use another email")));
}

const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(",")[1]); r.onerror = () => no(new Error("That file can't be read.")); r.readAsDataURL(blob); });
// Pictures are made smaller in the browser. This also removes hidden details such as where a photo was taken.
async function prepare(f) {
  if (f.type === "application/pdf") {
    if (f.size > 4 * MB) throw new Error(f.name + " is too big. PDF files can have up to 4 MB.");
    return { name: f.name, type: f.type, data: await base64(f) };
  }
  if (!/^image\/(jpeg|png|webp)$/.test(f.type)) throw new Error("Use pictures (JPG, PNG) or PDF files.");
  const img = await createImageBitmap(f).catch(() => { throw new Error(f.name + " can't be read as a picture."); });
  const k = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return { name: f.name, type: "image/jpeg", data: await base64(await new Promise(r => c.toBlob(r, "image/jpeg", .85))) };
}

function ask(me) {
  const text = h("textarea", { id: "text", rows: "7", maxlength: "12000" }); text.value = draft; text.addEventListener("input", () => { draft = text.value; });
  const names = h("ul", { class: "rows" });
  const show = () => names.replaceChildren(...files.map((f, i) => h("li", null, h("span", null, f.name), h("button", { type: "button", class: "btn quiet", onclick: () => { files.splice(i, 1); show(); } }, "Remove"))));
  show();
  const input = h("input", { id: "files", type: "file", multiple: true, accept: "image/jpeg,image/png,image/webp,application/pdf", onchange: () => busy(null, async () => {
    const chosen = [...input.files]; input.value = "";
    if (files.length + chosen.length > 5) throw new Error("Add at most 5 files.");
    for (const f of chosen) { files.push(await prepare(f)); show(); }
  }) });
  const agree = h("input", { type: "checkbox", id: "agree" }), now = h("input", { type: "checkbox", id: "now" });
  const tick = (box, label) => h("label", { class: "tick" }, box, label);
  const ready = () => {
    if (text.value.trim().length < 20 && !files.length) throw new Error("Tell us a little more, or add a screenshot.");
    if (files.reduce((s, f) => s + f.data.length * .75, 0) > 8e6) throw new Error("Your files are too big together. The limit is 8 MB.");
  };
  const run = btn => busy(btn, async () => {
    ready();
    if (!agree.checked) throw new Error("Please tick the box, so we may send your evidence for this check.");
    if (!team && !free && !now.checked) throw new Error("Please confirm that the check should start now.");
    const old = btn.textContent; btn.textContent = "Checking, up to a minute…";
    try { last = await api.check({ text: text.value, files: files.map(({ type, data }) => ({ type, data })), lang: document.documentElement.lang }); }
    finally { btn.textContent = old; }
    files = []; draft = ""; app.replaceChildren(answer(last), again()); scrollTo(0, 0);
  });
  const paid = team || free || me.balance > 0;
  const promo = h("input", { id: "promo", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "40", oninput: () => { pay.textContent = promo.value.trim() ? "Use code and continue" : payText; } });
  const payText = "Pay " + price + " for one check";
  const buy = btn => busy(btn, async () => {
    try { sessionStorage.setItem("vb_check_text", text.value); } catch (x) {}
    const done = await api.buy(promo.value.trim());
    if (api.test) await home(done);
  });
  // Enter in the code field uses the code instead of sending the form.
  promo.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); buy(pay); } });
  const pay = h("button", { type: "button", class: "btn primary", onclick: e => buy(e.currentTarget) }, payText);
  return h("div", null,
    h("form", { class: "card", onsubmit: e => { e.preventDefault(); run(e.submitter); } }, h("h2", null, "What happened?"),
      h("div", { class: "field" }, h("label", { for: "text" }, "Tell us in your own words, or paste the message"), text, h("p", { class: "hint" }, "Who contacted you, how, and what do they want you to do?")),
      h("div", { class: "field" }, h("label", { for: "files" }, "Add evidence"), input, h("p", { class: "hint" }, "Up to 5 screenshots or PDF files. Cover passwords, codes and card numbers first. Never add intimate pictures or pictures of children."), names),
      paid && tick(agree, team || api.localAi ? "This is invented evidence. I know it is sent to DeepSeek, stored in China, and may be used to train its AI."
        : h("span", null, "Send my text and files to our AI provider, Anthropic, for this check. Nelmiko keeps the answer, not the evidence. ", h("a", { href: "../privacy/#scam", target: "_blank", rel: "noopener" }, "What happens to them"))),
      paid && !team && !free && tick(now, h("span", null, "Start the check now. I know that once I have the answer, I can no longer withdraw from the purchase. ", h("a", { href: "../terms/#withdrawal", target: "_blank", rel: "noopener" }, "Terms"))),
      paid ? h("button", { class: "btn primary" }, "Check it now") : h("div", null, h("div", { class: "field promo" }, h("label", { for: "promo" }, "Promo code (optional)"), promo, api.test && h("p", { class: "hint" }, "In this test version the code is TEST.")), pay),
      h("p", { class: "hint" }, team ? "Team test: checks are free here." : free ? "Free during our launch, a few checks per person and day. An AI writes the answer." : paid ? "You have " + me.balance + " paid " + (me.balance === 1 ? "check." : "checks.") : "You pay once. No subscription. If the check doesn't work, you keep it. An AI writes the answer." + (api.test ? "" : " Payment opens on Stripe; add your files after paying."))),
    me.checks.length ? card("Your earlier checks", h("ul", { class: "rows" }, me.checks.map(c => h("li", null, h("span", null, title(c.result), h("small", null, new Date(c.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }))),
      h("span", { class: "actions" }, h("button", { type: "button", class: "btn quiet", onclick: () => { app.replaceChildren(answer(c.result), again()); scrollTo(0, 0); } }, "Open"),
        h("button", { type: "button", class: "btn quiet", onclick: e => busy(e.currentTarget, async () => { await api.remove(c.id); await home("Deleted."); }) }, "Delete")))))) : null,
    h("div", { class: "actions" }, h("button", { type: "button", class: "btn quiet", onclick: () => busy(null, async () => { await api.signOut(); files = []; draft = ""; await home(); }) }, "Sign out"),
      h("button", { type: "button", class: "btn quiet", onclick: e => { const b = e.currentTarget;
        if (!b.dataset.sure) { b.dataset.sure = "1"; b.classList.add("danger"); b.textContent = me.balance ? "Delete everything, also my unused paid check?" : "Delete my account and all answers?"; return; }
        busy(b, async () => { await api.deleteMe(); files = []; draft = ""; await home("Your account and answers are deleted."); }); } }, "Delete my account")));
}

const title = r => ({ likely_scam: "This is probably a scam", suspicious: "Be careful: there are warning signs", no_signs_found: "We found no clear warning signs", not_enough_information: "We can't tell from this" })[r.verdict];
const day = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
function lookup(f) {
  const w = f.warning, age = f.days == null ? null : f.days < 60 ? f.days + " days" : f.days < 730 ? Math.floor(f.days / 30.4) + " months" : Math.floor(f.days / 365.25) + " years";
  return h("li", null, h("b", null, f.address),
    w && h("p", { class: "warned" }, (w.exact ? "Official warning" : "Official warning about another address of " + f.domain) + " from " + w.authority + ", " + day(w.date) + ". ", /^https:\/\//.test(w.url) && h("a", { href: w.url, target: "_blank", rel: "noopener noreferrer" }, "See the source")),
    h("p", null, f.shared ? "Anyone can get an address there, so its age says nothing." : age ? `The domain was registered on ${day(f.registered)}. It was ${age} old at the time of this check.` + (f.days < 180 ? " Be careful if they claim to be an established company." : "") : "We couldn't find out how old the domain is."));
}
function answer(r) {
  const bad = r.verdict === "likely_scam", mid = r.verdict === "suspicious";
  return h("div", null,
    h("section", { class: "card verdict " + (bad ? "bad" : mid ? "mid" : "") }, h("h2", null, title(r)),
      r.likelihood != null && h("p", { class: "big" }, "About " + r.likelihood + "% likely to be a scam"),
      r.likelihood != null && h("div", { class: "meter", role: "img", "aria-label": r.likelihood + " out of 100" }, h("span", { style: "width:" + r.likelihood + "%" })),
      h("p", null, r.summary), h("p", { class: "hint" }, "An AI wrote this from what you shared. It is an estimate, not a guarantee, so check important facts yourself." + (r.verdict === "no_signs_found" ? " No warning signs doesn't mean it is safe." : ""))),
    r.lost && h("div", { class: "warn" }, "Money or access may already be gone. Call your bank or provider now, before you read on. ", h("a", { href: "../scammed/" }, "What to do first")),
    r.next_steps.length ? card("What to do now", list(r.next_steps, "ol")) : null,
    r.scheme ? card("It matches a known scam", h("p", null, h("a", { href: "../scams/" + encodeURIComponent(r.scheme.slug) + "/" }, r.scheme.title)), h("p", null, r.why_it_matches)) : card("No known scam matches", h("p", null, "It doesn't fit a scam in our library. New scams appear all the time, so go by the signs below.")),
    r.signs.length ? card("What we noticed", h("ul", { class: "blocks" }, r.signs.map(s => h("li", null, h("b", null, s.evidence), h("p", null, s.why))))) : null,
    r.lookups && r.lookups.length ? card("What we looked up", h("ul", { class: "blocks" }, r.lookups.map(lookup)),
      h("p", { class: "hint" }, (r.lookups.every(f => f.searched) ? "We searched the blacklist of the French financial regulator AMF (open data, data.gouv.fr) and single warnings from other regulators." : "We couldn't search the regulators' warning lists this time.") + " No warning doesn't mean that an address is safe, and an old domain isn't proof either.")) : null,
    r.missing.length ? card("What we couldn't see", list(r.missing)) : null);
}
const again = () => h("p", null, h("button", { type: "button", class: "btn", onclick: () => home() }, "Check something else"));

async function home(message) {
  app.replaceChildren(await api.email() ? ask(await api.mine()) : signIn());
  if (message) say(message);
}

(async () => {
  // Text written before paying comes back after the Stripe page. It stays in this browser tab.
  try { draft = sessionStorage.getItem("vb_check_text") || ""; sessionStorage.removeItem("vb_check_text"); } catch (x) {}
  const bar = document.getElementById("testbar");
  bar.hidden = !(team || api && api.test);
  if (team || api && api.localAi) bar.querySelector("p").replaceChildren(h("b", null, "Real answers from DeepSeek. "), "Use invented evidence only, never a real person's messages or documents. They are stored in China and may be used for AI training.");
  if (!api) return app.replaceChildren(card("Opening soon", h("p", null, "The scam check isn't open yet. Until then, see whether it matches a scam we have documented."), h("p", null, h("a", { class: "btn primary", href: "../scams/" }, "Open the scam library"))));
  await busy(null, async () => {
    await home();
    if (real && params.has("paid")) {
      history.replaceState(null, "", location.pathname);
      // Stripe's confirmation can arrive a few seconds after the person does.
      for (let i = 0; i < 10 && await api.email() && !(await api.mine()).balance; i++) { say("Waiting for the payment to arrive…"); await new Promise(r => setTimeout(r, 2000)); }
      await home((await api.mine()).balance ? "Payment received. You can check now." : "The payment hasn't arrived yet. Reload this page in a minute.");
    }
  });
})();
