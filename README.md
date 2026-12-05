# BTP Desk

## Supabase setup

For a new public desk project, run `supabase/basic-schema.sql` in the Supabase SQL
Editor. For a project created from `supabase/schema.sql`, run
`supabase/migrations/003_public_entry.sql` to enable the public desk workflow.
Do not run that migration against the basic schema; it assumes the authenticated
schema's `user_id` column.

The canonical public `submit_entry` RPC takes nine named arguments:
`p_entry_id`, `p_student_id`, `p_photographer_id`, `p_device_id`, `p_branch`,
`p_photo_ids`, `p_photo_ids_raw`, `p_kind`, and `p_created_at_client`.
The app also supports the older five-argument RPC only when `p_last4` uniquely
identifies the exact student; otherwise it stops rather than submit to the wrong
student. Keep the Supabase SQL and deployed frontend on the same contract.
Student and photographer reference data are read through the `lookup_student`
and `get_photographers` RPCs, not direct browser table access.

Set `VITE_SUPABASE_URL` and a Supabase publishable/anon key in `.env.local`.
Never put a Supabase secret or service-role key in the browser app.

## Development

```bash
npm install
npm run dev
npm run build
```
