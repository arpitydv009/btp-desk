# BTP Desk

Keyboard-driven desk app for logging senior photo IDs. Vite + React + Supabase, hosted on Vercel.

Core rule: **save locally first, sync to Supabase second, never delete anything.**

## Setup

1. **Supabase:** create a project, open SQL Editor, run `supabase/schema.sql`.
2. **Auth:** Authentication → Providers → Email → turn **off** "Allow new users to sign up". Create each operator under Authentication → Users. Otherwise anyone who finds the URL could sign up and read the student list.
3. **Admin + photographers:** run the two snippets at the bottom of `schema.sql` (make yourself admin, add photographers, mark one `is_default`).
4. **Env:** `cp .env.example .env.local` and fill in the project URL and anon key.
5. **Students:** see below.
6. `npm install && npm run dev`

## Importing the Excel file

```bash
npm install
node scripts/import-students.mjs students.xlsx --inspect        # sheets, headers, sample rows
node scripts/import-students.mjs students.xlsx                  # dry run: validation report only
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
  node scripts/import-students.mjs students.xlsx --apply        # writes to Supabase
```

- Columns are auto-detected from headers; override with `--roll="..." --name="..." --branch="..."`.
- Missing names/rolls and duplicate rolls are listed in the terminal and in `import-report.json`. They are never imported silently. `--apply` refuses to run while problems exist unless you pass `--skip-invalid`.
- Last-4 codes are **not** guaranteed unique. In the 2023 list, 15 pairs share them (2023UAR8001-8015 and 2023UCI8001-8015). They are imported and reported, and at the desk the operator gets a small picker (press 1 or 2).
- For a sheet with no header row, add `--no-header` and name columns as "Column 1", "Column 2", ...
- Other Excel columns (e.g. email) go into `students.extra`.
- Re-running is safe (upsert on `roll_number`).
- The service-role key is only for this script on your own machine. It never goes in `.env.local` or Vercel.

## Deploy (Vercel)

Import the repo, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, deploy. `vercel.json` handles routing.

## How it works

**Entry flow:** last 4 digits → Enter → name/roll/branch appear (from the local student cache, so it works offline) → photo IDs → Enter.

On the final Enter: write to IndexedDB with strict durability → only after the browser confirms the commit, show the green tick, clear fields, keep the photographer, refocus the digits → sync starts in the background.

**Sync states:** `pending` (saved locally), `synced` (Supabase confirmed), `failed` (server rejected it; retried automatically every 20 s and on reconnect, plus a Retry button). A network error leaves the entry `pending`. Entries are never deleted locally.

**Idempotency:** each entry gets a UUID on the device. `submit_entry` ignores an id it has already stored, so retries and repeated syncs cannot create duplicates.

**Concurrency:** `submit_entry` takes a per-student advisory lock, so simultaneous submissions for one student on two desks are both kept, in order.

**Re-entry vs retake:** when a student already has entries, a small "Add photos / Retake" switch appears under the student card. Add photos appends (default). Retake stores the new entry and marks older active entries `superseded`. Nothing is deleted. Admin shows both, labelled.

**Branch:** the branch confirmed at the desk is stored on the entry. The imported branch in `students` is left untouched.

**No photo-ID clash detection** exists anywhere.

**Isolation:** the sidebars list only the signed-in user's entries on this device. In the cloud, RLS lets operators read only their own entries and admins read all. All writes go through the `submit_entry` / `heartbeat` functions.

**Admin (`#/admin`):** totals, per-desk status (pending/failed counts reported by each desk's heartbeat), and an entry table filterable by operator, desk and photographer. Entries still on a desk's device appear in the table only after they sync; until then the desk's pending count shows in the Desks table.

**Matching team output:** `select * from student_photo_summary;` (as admin) gives one row per student with all active photo IDs.

## Test checklist

- Two desks saving at once, including the same student.
- Same student twice: Add photos, then Retake.
- Airplane mode: save entries, confirm they show as Pending, reconnect, confirm they move to Synced.
- Refresh and close the browser with pending entries; reopen and confirm they are still there and sync.
- Hold Enter / double-click Save: only one entry.
- Operator opens `#/admin`: blocked, and the data is blocked by RLS regardless.
