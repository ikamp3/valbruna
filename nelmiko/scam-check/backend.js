// Two connections with the same functions: the real one (Supabase), and a test one that sends nothing anywhere.
export function realBackend(cfg, team) {
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; };
  async function call(name, body) {
    const { data, error } = await sb.functions.invoke(name, { body: body || {} });
    if (!error) return data;
    const info = error.context && error.context.json ? await error.context.json().catch(() => null) : null;
    throw new Error(info && info.error || "No connection. Check your internet and try again.");
  }
  return {
    email: async () => { const s = (await sb.auth.getSession()).data.session; return s ? s.user.email : null; },
    sendCode: async email => ok(await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })),
    verify: async (email, token) => ok(await sb.auth.verifyOtp({ email, token, type: "email" })),
    signOut: () => sb.auth.signOut(),
    deleteMe: async () => { ok(await sb.rpc("delete_me")); await sb.auth.signOut({ scope: "local" }); },
    mine: async () => ok(await sb.rpc("check_mine")),
    remove: async id => ok(await sb.rpc("check_delete", { p_check: id })),
    buy: async code => { location.href = (await call("buy-check", { code })).url; },
    check: async input => (await call("scam-check", { ...input, team })).result
  };
}

// Invented answer. It shows what the page does; it does not judge what you type.
const EXAMPLE = {
  verdict: "likely_scam", likelihood: 90, scheme: { slug: "fake-investor-proof-of-funds", title: "The fake investor who wants proof of funds" },
  why_it_matches: "The order of events fits: a stranger offers an investment, wants to meet abroad, and first wants to see a commission in crypto in your wallet. What we can't see is who is behind the offer.",
  summary: "This looks very much like a fake investor. Don't put money into a wallet, and don't travel to close the deal.",
  signs: [
    { evidence: "“our partner only needs to see the 10% in USDC”", why: "A real investor proves they have money. They don't ask you to prove it." },
    { evidence: "“you don't send it to anyone”", why: "They don't need you to send it. Getting into the wallet is enough." },
    { evidence: "“we can sign in Amsterdam on Friday”", why: "A short deadline leaves you no time to check who they are." }
  ],
  missing: ["What is the full legal name of the fund?", "Did you find them, or did they contact you first?"],
  lookups: [{ address: "info@invented-fund.example", domain: "invented-fund.example", shared: false, registered: "2026-10-20", days: 45, warning: null, searched: true }],
  next_steps: ["Don't fund or open a wallet for them.", "Look up the fund in an official company register yourself, not through their links.", "Ask for a normal bank transfer and offer nothing up front.", "Keep all messages and report the contact to the police."],
  lost: false
};
export function testBackend(free) {
  let email = null, balance = 0, n = 0, checks = [];
  const wait = ms => new Promise(r => setTimeout(r, ms));
  return {
    test: true,
    email: async () => email,
    sendCode: async () => {},
    verify: async (e, code) => { if (!/^\d{6,10}$/.test(code)) throw new Error("invalid"); email = e; },
    signOut: async () => { email = null; },
    deleteMe: async () => { email = null; balance = 0; checks = []; },
    mine: async () => ({ balance, checks }),
    remove: async id => { checks = checks.filter(c => c.id !== id); },
    buy: async code => { await wait(300); if (code && code.toUpperCase() !== "TEST") throw new Error("This code isn't valid or has been used up."); balance++; return code ? "Code accepted. This check is free." : "Test payment done. Nothing was charged."; },
    check: async () => {
      if (!free && !balance) throw new Error("You have no check left.");
      await wait(1200); if (!free) balance--;
      checks = [{ id: String(++n), at: new Date().toISOString(), result: EXAMPLE }, ...checks];
      return EXAMPLE;
    }
  };
}

// On the developer's own computer: real answers from DeepSeek through research/checker/server.py. Never available online.
export async function localAiBackend() {
  const on = await fetch("/local-ai").then(r => r.ok ? r.json() : null).catch(() => null);
  if (!on || !on.ready) return null;
  const { buildDeepSeekRequest, readDeepSeek, problemWith } = await import("../supabase/functions/scam-check/core.js");
  const { checkWithLookup, makeLookup } = await import("../supabase/functions/scam-check/lookup.js");
  const look = makeLookup({ get: (u, o) => fetch(/^https:/.test(u) ? "/registry?url=" + encodeURIComponent(u) : u, o), ownUrl: "../scams/warnings.json", amfUrl: "/amf-list" });
  const library = await (await fetch("../scams/library.json")).json(), me = testBackend();
  let checks = [], n = 0;
  return { ...me, localAi: true,
    mine: async () => ({ balance: (await me.mine()).balance, checks }),
    remove: async id => { checks = checks.filter(c => c.id !== id); },
    deleteMe: async () => { checks = []; await me.deleteMe(); },
    check: async input => {
      const problem = problemWith(input);
      if (problem) throw new Error(problem);
      if (input.files.some(f => f.type === "application/pdf")) throw new Error("DeepSeek can only read pictures, not PDF files. Use a screenshot.");
      const ask = async facts => {
        const r = await fetch("/local-ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(buildDeepSeekRequest(library, input, facts)) });
        const reply = await r.json();
        if (!r.ok) throw new Error(reply.error);
        return readDeepSeek(reply, library);
      };
      const result = await checkWithLookup(input, ask, look);
      checks = [{ id: "ai" + ++n, at: new Date().toISOString(), result }, ...checks];
      return result;
    }
  };
}
