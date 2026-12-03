// Test backend: runs the real ../supabase/case_rooms.sql in a Postgres database inside this browser tab,
// filled with invented people. Nothing is sent anywhere, and reloading the page starts again.
import { PGlite } from "https://cdn.jsdelivr.net/npm/@electric-sql/pglite@0.2.17/dist/index.js";

// Minimal stand-ins for the parts Supabase provides (accounts, sign-in details, file storage).
const SUPABASE_PARTS = `
  create role anon nologin; create role authenticated nologin;
  create schema auth; create schema storage;
  create table auth.users (id uuid primary key);
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text,
    created_at timestamptz default clock_timestamp(), unique (bucket_id, name));
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema auth, storage, public to anon, authenticated;
  grant all on storage.objects to anon, authenticated;
  -- Supabase opens new tables and functions to these roles by default. Copied here, so the tests prove our own file closes them.
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
`;

const uid = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
export const PEOPLE = {
  member: { label: "Member", id: uid(1), aal: "aal1" },
  applicant: { label: "New person", id: uid(50), aal: "aal1" },
  host: { label: "Host", id: uid(99), aal: "aal2" }
};

const MEMBERS = [ // user, nickname, country, first payment, loss, bank, police, proof
  [1, "Blue Heron", "AT", "2026-03", 18500, true, false, "payment"],
  [2, "Quiet Maple", "CZ", "2026-04", 9200, true, true, "police_report"],
  [3, "Silver Otter", "DE", "2026-03", 42000, true, true, "payment"],
  [4, "Amber Finch", "DE", "2026-05", 6400, false, false, "chat_and_detail"],
  [5, "Northern Lynx", "CZ", "2026-05", 27000, true, true, "payment"],
  [6, "Gentle Willow", "GB", "2026-06", 11300, true, false, "payment"]
];
const WAITING = [[7, "Misty Robin", "CZ", "2026-06", 15000, true, false]];
const POSTS = [ // user (null = host), text, status
  [null, "Welcome, everyone. Please write down your own story for yourself before you read the others. If the police ask you later, it helps that your memory is your own.", "approved"],
  [1, "I thought I was the only one. I haven't told my family yet.", "approved"],
  [2, "You're not alone. I reported it last week. The officer was kind, and the guide here told me what to bring.", "approved"],
  [5, "Same “adviser”, same friendly voice. He called every Sunday evening.", "approved"],
  [3, "Someone wrote to me on another site and said he can get everything back for 10%. Is that real?", "approved"],
  [null, "No. Nobody honest asks for money to get your money back. Don't answer, and tell us if it happens again.", "approved"],
  [4, "I finally called my bank today. Should I bring the chat to the police printed or on my phone?", "waiting"]
];
const CLUES = [["Same “adviser” on the phone", 5], ["Same receiving bank account", 3], ["Same trading app", 6]];

export async function createBackend() {
  const schema = await (await fetch("../supabase/case_rooms.sql", { cache: "no-store" })).text();
  const db = new PGlite();
  await db.exec(SUPABASE_PARTS);
  await db.exec(schema);

  for (const id of [...MEMBERS, ...WAITING].map(m => uid(m[0])).concat(PEOPLE.applicant.id, PEOPLE.host.id)) {
    await db.query("insert into auth.users values ($1)", [id]);
  }
  await db.query("insert into public.room_hosts values ($1)", [PEOPLE.host.id]);
  await db.query("insert into public.room (title, about) values ($1, $2)", ["Northvale Trading", "Fake crypto trading platform. Invented for this test."]);
  for (const m of [...MEMBERS, ...WAITING]) {
    await db.query(`insert into public.room_members (user_id, nickname, country, first_payment, loss_eur, bank_contacted, police_reported, status, proof_type, checked_on)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [uid(m[0]), ...m.slice(1, 7), m[7] ? "checked" : "waiting", m[7] || null, m[7] ? "2026-12-01" : null]);
  }
  for (const [i, p] of POSTS.entries()) {
    await db.query(`insert into public.room_posts (member_id, body, status, created_at)
      values ((select id from public.room_members where user_id = $1), $2, $3, now() - make_interval(hours => $4))`,
      [p[0] ? uid(p[0]) : null, p[1], p[2], (POSTS.length - i) * 7]);
  }
  for (const c of CLUES) await db.query("insert into public.room_clues (label, members) values ($1, $2)", c);

  const blobs = new Map();
  const example = new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="420" height="240"><rect width="420" height="240" fill="#f5f7f6"/><text x="24" y="52" font-family="sans-serif" font-size="20" fill="#10181b">Invented payment receipt</text><text x="24" y="92" font-family="sans-serif" font-size="15" fill="#59666b">15,000 EUR to Northvale Trading</text></svg>`], { type: "image/svg+xml" });
  const examplePath = uid(7) + "/payment-" + crypto.randomUUID() + ".png";
  await db.query("insert into storage.objects (bucket_id, name) values ('room-evidence', $1)", [examplePath]);
  blobs.set(examplePath, example);

  // Every call runs with the limited rights of the person, exactly as on Supabase. person = null: not signed in.
  let queue = Promise.resolve();
  function as(person, sql, params) {
    const run = () => db.transaction(async tx => {
      await tx.query("select set_config('request.jwt.claims', $1, true)", [person ? JSON.stringify({ sub: person.id, aal: person.aal }) : "{}"]);
      await tx.exec("set local role " + (person ? "authenticated" : "anon"));
      return tx.query(sql, params);
    });
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  return {
    as, uid,
    session: person => ({
      async rpc(name, args = {}) {
        const keys = Object.keys(args);
        const r = await as(person, `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as v`, keys.map(k => args[k]));
        return r.rows[0].v;
      },
      async upload(path, file) {
        await as(person, "insert into storage.objects (bucket_id, name) values ('room-evidence', $1)", [path]);
        blobs.set(path, file);
      },
      async open(path) {
        const r = await as(person, "select name from storage.objects where bucket_id = 'room-evidence' and name = $1", [path]);
        if (!r.rows.length) throw new Error("You can't open this file.");
        return URL.createObjectURL(blobs.get(path));
      },
      async remove(paths) {
        for (const p of paths) {
          const r = await as(person, "delete from storage.objects where bucket_id = 'room-evidence' and name = $1 returning name", [p]);
          if (!r.rows.length) throw new Error("The file could not be deleted.");
          blobs.delete(p);
        }
      }
    })
  };
}
