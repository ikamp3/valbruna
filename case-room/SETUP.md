# Case room: test version

- `index.html` is the test room. Switch between Member, New person and Host at the top.
- `tests.html` runs the privacy tests. Every line must say OK. Run it after every change.
- `../supabase/case_rooms.sql` holds the database, the access rules and the private file storage.

Everything runs inside your browser with invented people. Nothing is saved or sent, and reloading starts again.
The pages must come from a web server (the live site or a local preview); opening the file directly doesn't work.

## Before real victims use it

1. A lawyer answers the questions in the pilot plan, including storing evidence files.
2. Move Supabase to the paid plan (backups, and the project never pauses).
3. Run `case_rooms.sql` in Supabase, add the host to `room_hosts`, and add the room's title to `room`.
4. Build the sign-in page for members, and the host sign-in with two-step login. Not built yet.
5. Repeat the privacy tests against the real Supabase project. The test version imitates its accounts and file storage.
6. Have someone independent review the security.

Evidence files never go to GitHub. They belong only in the private `room-evidence` storage.
