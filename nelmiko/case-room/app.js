// Case room pages. `api` is one signed-in person's connection: rpc, upload, open, remove.
// Everything people write is shown as text, never as HTML.

const COUNTRIES = { CZ: "Czechia", DE: "Germany", AT: "Austria", GB: "United Kingdom", US: "United States", AU: "Australia", XX: "Another country" };
const KINDS = { payment: "Proof of payment", chat: "Chat or email", police: "Police report", other: "Something else" };
const PROOFS = { payment: "Payment", police_report: "Police report", chat_and_detail: "Chat plus a matching detail" };
const REASONS = { recovery_offer: "Offers to get money back", personal_details: "Shows personal details", hurtful: "Hurtful", other: "Something else" };
const TYPES = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" };
const RULES = [
  "No offers to get money back, and no fees, from anyone.",
  "No real names, phone numbers, account numbers or links in posts.",
  "No accusations against named people. Those facts go to the police.",
  "No blame. Everyone here was deceived.",
  "What is said here stays here, except what you need for the police, your bank or your lawyer."
];
const POLICE = {
  CZ: "Police: call 158 or file a report at any police department.",
  DE: "Use your federal state's online police station (Onlinewache) or go to any police station.",
  AT: "File a report at any police station. Police: 133.",
  GB: "England, Wales and Northern Ireland: Report Fraud, 0300 123 2040. Scotland: Police Scotland, 101.",
  US: "Report it to the FTC at ReportFraud.ftc.gov, and to your local police.",
  AU: "Report it to Scamwatch and, if you lost money, to ReportCyber.",
  XX: "File a report with your local police."
};
const SOS = { GB: "999", US: "911", AU: "000", XX: "your local emergency number" };

function h(tag, props, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, "");
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter(k => k != null && k !== false));
  return n;
}
const money = n => "€" + Number(n).toLocaleString("en-US");
const when = t => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const count = (n, one, many) => n + " " + (n === 1 ? one : many);
const select = (id, options, first) => h("select", { id, name: id, required: true },
  first && h("option", { value: "" }, first), Object.entries(options).map(([v, l]) => h("option", { value: v }, l)));
const field = (id, label, control, hint) => h("div", { class: "field" }, h("label", { for: id }, label), control, hint && h("p", { class: "hint" }, hint));
const card = (title, ...kids) => h("section", { class: "card" }, h("h2", null, title), ...kids);

export function mount(root, api, mode) {
  let alive = true;
  const status = h("p", { class: "status", role: "status", "aria-live": "polite" });
  const body = h("div");
  root.replaceChildren(status, body);

  function say(text, bad) { status.textContent = text || ""; status.className = "status" + (text ? " on" : "") + (bad ? " bad" : ""); }
  function problem(e) {
    const m = String((e && e.message) || "");
    return /constraint|syntax|invalid input|permission denied|policy|duplicate/i.test(m) || !m ? "That didn't work. Check what you entered and try again." : m;
  }
  // Runs an action, reloads the page content and reports the result. Returns true when it worked.
  async function act(fn, done, button) {
    if (button) button.disabled = true;
    try { await fn(); await load(); say(done); return true; }
    catch (e) { say(problem(e), true); return false; }
    finally { if (button) button.disabled = false; }
  }
  const button = (label, fn, done, cls) => h("button", { type: "button", class: cls || "btn", onclick: e => act(fn, done, e.currentTarget) }, label);
  // Second click confirms; used for anything that can't be undone.
  function confirmButton(label, question, fn, done) {
    const b = h("button", { type: "button", class: "btn quiet", onclick: e => {
      if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = question; b.classList.add("danger"); return; }
      act(fn, done, e.currentTarget);
    } }, label);
    return b;
  }
  async function openFile(path) {
    try {
      const url = await api.open(path);
      const pdf = path.endsWith(".pdf");
      const box = h("dialog", { class: "viewer", "aria-label": "Evidence file" },
        pdf ? h("iframe", { src: url, title: "Evidence file" }) : h("img", { src: url, alt: "Evidence file" }),
        h("button", { type: "button", class: "btn", onclick: () => box.close() }, "Close"));
      box.addEventListener("close", () => { URL.revokeObjectURL(url); box.remove(); });
      root.append(box); box.showModal();
    } catch (e) { say(problem(e), true); }
  }
  const fileName = path => KINDS[path.split("/")[1].split("-")[0]];

  // ---------- member ----------
  function uploads(me) {
    const input = h("input", { id: "file", type: "file", accept: Object.keys(TYPES).join(","), required: true });
    const kind = select("kind", KINDS);
    return card("Your private evidence",
      h("p", null, "Only you and the host can open these files. Other members never see them."),
      me.files.length ? h("ul", { class: "rows" }, me.files.map(f => h("li", null,
        h("span", null, fileName(f.path), h("small", null, "Added " + when(f.at))),
        h("span", { class: "actions" }, h("button", { type: "button", class: "btn quiet", onclick: () => openFile(f.path) }, "Open"),
          confirmButton("Delete", "Delete for good?", () => api.remove([f.path]), "File deleted.")))))
        : h("p", { class: "muted" }, "No files yet."),
      h("form", { class: "upload", onsubmit: async e => {
        e.preventDefault();
        const f = input.files[0];
        if (!f) return say("Choose a file first.", true);
        if (!TYPES[f.type]) return say("Use a photo or screenshot (JPG or PNG) or a PDF.", true);
        if (f.size > 10485760) return say("That file is too big. The limit is 10 MB.", true);
        if (me.files.length >= 10) return say("You have reached the limit of 10 files. Delete one first.", true);
        await act(() => api.upload(`${me.uid}/${kind.value}-${crypto.randomUUID()}.${TYPES[f.type]}`, f), "File added. Only you and the host can open it.", e.submitter);
      } }, field("kind", "What is it?", kind), field("file", "File", input, "JPG, PNG or PDF, up to 10 MB. Cover card numbers and passwords first."),
        h("button", { class: "btn primary" }, "Upload privately")));
  }
  const leave = (me, label) => confirmButton(label, "Delete my posts and files?", async () => {
    if (me.files.length) await api.remove(me.files.map(f => f.path));
    await api.rpc("room_leave");
  }, "Done. Your details, posts and files are deleted.");

  function join() {
    const months = h("input", { id: "month", type: "month", required: true, min: "2010-01", max: new Date().toISOString().slice(0, 7), placeholder: "2026-03" });
    const code = h("input", { id: "code", required: true, autocomplete: "off", spellcheck: "false" });
    const loss = h("input", { id: "loss", type: "number", inputmode: "numeric", min: "0", max: "100000000", step: "1", required: true });
    const country = select("country", COUNTRIES, "Choose");
    const tick = (id, label) => h("label", { class: "tick" }, h("input", { type: "checkbox", id }), label);
    const on = id => root.querySelector("#" + id).checked;
    return h("div", { class: "narrow" },
      h("h1", null, "Join the ", h("em", null, "case room")),
      h("p", { class: "lead" }, "A private room for people hit by the same scam. Joining is free. We check that it happened to you, so scammers stay out."),
      h("div", { class: "warn" }, "We can't promise your money back, and we will never ask you for money, a password or a code."),
      card("Before you start", h("p", null, "Write down what happened in your own words and keep it for yourself. Do it before you read other people's stories: if the police ask you later, your memory is your own.")),
      h("form", { class: "card", onsubmit: async e => {
        e.preventDefault();
        if (!on("own")) return say("Please write down your own story first, then tick the box.", true);
        await act(() => api.rpc("room_join", { p_code: code.value, p_country: country.value, p_first_payment: months.value, p_loss_eur: Math.round(Number(loss.value)),
          p_bank: on("bank"), p_police: on("police"), p_rules: on("rules") }), "Thank you. The host will check your request.", e.submitter);
      } },
        field("code", "Invitation code", code, "The host gave you this. It works once."),
        h("div", { class: "pair" }, field("country", "Country", country), field("month", "First payment", months)),
        field("loss", "Roughly how much did you lose, in euros?", loss, "Other members never see your amount."),
        tick("bank", "I have told my bank"), tick("police", "I have reported it to the police"),
        h("h3", null, "Room rules"), h("ul", null, RULES.map(r => h("li", null, r))),
        tick("own", "I have written down my own story"), tick("rules", "I accept the room rules"),
        h("button", { class: "btn primary" }, "Ask to join")));
  }

  function waiting(me) {
    return h("div", { class: "narrow" },
      h("h1", null, "Hello, ", h("em", null, me.nickname)),
      h("p", { class: "lead" }, "That is your name in the room, so nobody sees your real one. Tell it to the host when you speak."),
      card("What happens next", h("ol", null,
        h("li", null, "Add at least one piece of evidence below."),
        h("li", null, "The host looks at it and may ask you for a short video call."),
        h("li", null, "Once you are approved, the room opens here."))),
      uploads(me),
      card("Changed your mind?", h("p", null, "Your details and files will be deleted."), leave(me, "Withdraw my request")));
  }

  function roomView(v, me) {
    const s = v.stats;
    const step = (key, title, text, done) => h("li", { class: done ? "done" : "" }, h("label", { class: "tick" },
      h("input", { type: "checkbox", checked: done, onchange: e => act(() => api.rpc("room_progress",
        { p_bank: key === "bank" ? e.target.checked : v.me.bank, p_police: key === "police" ? e.target.checked : v.me.police }), "Saved.") }),
      h("span", null, h("b", null, title), h("small", null, text))));
    const text = h("textarea", { id: "post", rows: "3", maxlength: "2000", required: true });
    const reportMenu = p => h("details", { class: "report" }, h("summary", null, "Report"),
      h("div", { class: "actions" }, Object.entries(REASONS).map(([k, l]) => button(l, () => api.rpc("room_report", { p_post: p.id, p_reason: k }), "Thank you. The host will look at it.", "btn quiet"))));
    return h("div", null,
      h("header", { class: "roomhead" }, h("div", null, h("p", { class: "eyebrow" }, "Case room · you are " + v.me.nickname), h("h1", null, v.room.title), h("p", { class: "muted" }, v.room.about)),
        h("span", { class: "pill" }, "Private · checked members")),
      h("dl", { class: "stats" }, [["Members", s.members], ["Countries", s.countries], ["Police reports", s.police], ["Reported losses", s.loss == null ? "Hidden" : "about " + money(s.loss)]]
        .map(([k, n]) => h("div", null, h("dt", null, k), h("dd", null, String(n))))),
      h("div", { class: "warn" }, "Anyone who promises to get your money back for a fee is a scammer. Please report them."),
      h("div", { class: "cols" },
        h("div", null,
          h("form", { class: "card", onsubmit: e => { e.preventDefault(); act(() => api.rpc("room_post", { p_body: text.value }), "Sent. The host reads each post before it appears.", e.submitter); } },
            field("post", "Write to the room", text, "No real names, numbers or links."), h("button", { class: "btn primary" }, "Send")),
          h("section", { class: "card" }, h("h2", null, "Discussion"), h("ul", { class: "posts" }, v.posts.map(p => h("li", { class: p.host ? "host" : "" },
            h("p", { class: "by" }, h("b", null, p.host ? "Host" : p.nickname), h("span", null, [p.host ? "" : COUNTRIES[p.country], when(p.at)].filter(Boolean).join(" · ")), p.waiting && h("span", { class: "pill amber" }, "Waiting for the host")),
            h("p", { class: "text" }, p.body), !p.host && !p.mine && reportMenu(p)))))),
        h("div", null,
          card("Your next steps", h("ul", { class: "steps" },
            step("bank", "Tell your bank", "Ask them to stop or recall the payments.", v.me.bank),
            step("police", "Report it to the police", POLICE[v.me.country], v.me.police))),
          card("What we have in common", v.clues.length ? h("ul", { class: "rows" }, v.clues.map(c => h("li", null, h("span", null, c.label), h("b", null, count(c.members, "member", "members"))))) : h("p", { class: "muted" }, "Nothing yet. The host adds shared clues here.")),
          uploads(me),
          card("Need help right now?", h("p", null, "If you are thinking about hurting yourself, call " + (SOS[v.me.country] || "112") + " now. You matter more than the money.")),
          card("Leave the room", h("p", null, "This deletes your details, posts and files."), leave(me, "Leave")))));
  }

  // ---------- host ----------
  let invite = "";
  function hostView(v) {
    const wait = v.members.filter(m => m.status === "waiting"), members = v.members.filter(m => m.status === "checked");
    const update = h("textarea", { id: "update", rows: "3", maxlength: "2000", required: true });
    const clue = h("input", { id: "clue", maxlength: "120", required: true }), num = h("input", { id: "num", type: "number", min: "2", max: "10000", required: true });
    const facts = m => [COUNTRIES[m.country], "first paid " + m.first_payment, money(m.loss), m.bank ? "bank told" : "bank not told", m.police ? "reported to police" : "not reported"].join(" · ");
    const files = m => h("div", { class: "actions" }, m.files.length ? m.files.map(f => h("button", { type: "button", class: "btn quiet", onclick: () => openFile(f.path) }, "Open: " + fileName(f.path))) : h("small", null, "No evidence uploaded"));
    const none = t => h("p", { class: "muted" }, t);
    return h("div", null,
      h("header", { class: "roomhead" }, h("div", null, h("p", { class: "eyebrow" }, "Host page"), h("h1", null, v.room.title)),
        h("span", { class: "pill" }, count(wait.length + v.waiting.length + v.reports.length, "thing to do", "things to do"))),
      h("div", { class: "cols" },
        h("div", null,
          card("People asking to join", wait.length ? h("ul", { class: "blocks" }, wait.map(m => {
            const id = "proof-" + m.id, proof = select(id, PROOFS, "Choose the proof you checked");
            return h("li", null, h("b", null, m.nickname), h("p", { class: "muted" }, facts(m)), files(m), field(id, "Proof", proof),
              h("div", { class: "actions" }, button("Approve", () => api.rpc("host_approve_member", { p_member: m.id, p_proof: proof.value || null }), m.nickname + " is now in the room.", "btn primary"),
                confirmButton("Decline", "Decline and delete their data?", async () => {
                  if (m.files.length) await api.remove(m.files.map(f => f.path));
                  await api.rpc("host_decline_member", { p_member: m.id });
                }, "Declined. Their details and files are deleted.")));
          })) : none("Nobody is waiting.")),
          card("Posts to approve", v.waiting.length ? h("ul", { class: "blocks" }, v.waiting.map(p => h("li", null, h("b", null, p.nickname), h("p", { class: "text" }, p.body),
            h("div", { class: "actions" }, button("Approve", () => api.rpc("host_review_post", { p_post: p.id, p_approve: true }), "The post is in the room.", "btn primary"),
              button("Reject", () => api.rpc("host_review_post", { p_post: p.id, p_approve: false }), "The post was rejected."))))) : none("No posts are waiting.")),
          card("Reported posts", v.reports.length ? h("ul", { class: "blocks" }, v.reports.map(r => h("li", null, h("b", null, REASONS[r.reason]), h("p", { class: "muted" }, "Written by " + (r.nickname || "the host")), h("p", { class: "text" }, r.body),
            h("div", { class: "actions" }, button("Remove post", () => api.rpc("host_review_post", { p_post: r.post, p_approve: false }), "The post was removed.", "btn primary"),
              button("Keep post", () => api.rpc("host_close_report", { p_report: r.id }), "Report closed."))))) : none("No reports.")),
          h("form", { class: "card", onsubmit: e => { e.preventDefault(); act(() => api.rpc("host_post", { p_body: update.value }), "Your message is in the room.", e.submitter); } },
            h("h2", null, "Write as host"), field("update", "Message to everyone", update), h("button", { class: "btn primary" }, "Publish"))),
        h("div", null,
          card("Invite someone", h("p", null, "Each code works for one person and expires after 14 days."), invite && h("p", null, h("code", { class: "code" }, invite)), invite && h("p", { class: "hint" }, "Copy it now. It won't be shown again."),
            button("Create a code", async () => { invite = await api.rpc("host_invite"); }, "New invitation code created."), h("p", { class: "muted" }, count(v.invites, "unused code", "unused codes"))),
          card("Shared clues", v.clues.length ? h("ul", { class: "rows" }, v.clues.map(c => h("li", null, h("span", null, c.label, h("small", null, count(c.members, "member", "members"))), button("Remove", () => api.rpc("host_delete_clue", { p_clue: c.id }), "Clue removed.", "btn quiet")))) : none("None yet."),
            h("form", { onsubmit: e => { e.preventDefault(); act(() => api.rpc("host_add_clue", { p_label: clue.value, p_members: Number(num.value) }), "Clue added.", e.submitter); } },
              field("clue", "New clue", clue, "Describe it without the actual number, for example “Same bank account”."), field("num", "How many members share it?", num), h("button", { class: "btn" }, "Add clue"))),
          card(count(members.length, "member", "members"), h("ul", { class: "blocks" }, members.map(m => h("li", null, h("b", null, m.nickname), h("p", { class: "muted" }, facts(m) + " · checked: " + PROOFS[m.proof].toLowerCase()), files(m),
            confirmButton("Remove from room", "Remove and hide all their posts?", () => api.rpc("host_remove_member", { p_member: m.id }), m.nickname + " was removed."))))))));
  }

  // Keep half-written text when the page content reloads after another action.
  async function load() {
    const drafts = {};
    const me = mode === "host" ? null : await api.rpc("room_me");
    let next;
    if (mode === "host") next = hostView(await api.rpc("host_view"));
    else if (me.status === "checked") next = roomView(await api.rpc("room_view"), me);
    else if (me.status === "waiting") next = waiting(me);
    else if (me.status === "removed") next = h("div", { class: "narrow" }, h("h1", null, "You no longer have access"), h("p", { class: "lead" }, "The host removed you from this room. If you think this is a mistake, please contact the host."));
    else next = join();
    if (!alive) return;
    const last = document.activeElement && document.activeElement.form;
    for (const id of ["post", "update", "clue", "num"]) {
      const f = body.querySelector("#" + id);
      if (f && f.value && f.form !== last) drafts[id] = f.value;
    }
    body.replaceChildren(next);
    for (const [id, val] of Object.entries(drafts)) { const f = body.querySelector("#" + id); if (f) f.value = val; }
  }

  load().catch(e => say(problem(e), true));
  return () => { alive = false; };
}
