# Runbook: backups, restore and incidents

Everything the app keeps lives in one Supabase project (**KSPC**, `zdmgoysqcudbzbkvxmsz`, us-east-2):
the Postgres database (all business records), Supabase Auth (logins) and the private `media`
Storage bucket (floor plans, issue and room photos, SOP files). The Vercel deployment holds no data;
it can be redeployed from `main` at any time.

## 1. What is backed up automatically

| What | How | Kept |
| --- | --- | --- |
| Database (tables, functions, Auth users) | Supabase daily backups (Dashboard › Database › Backups) | Depends on the plan: 7 days on Pro, longer on Team/Enterprise. Free projects have none you can restore. |
| Database, to the minute | Point-in-time recovery (PITR), a paid add-on | As configured (7, 14 or 28 days) |
| Storage files (`media`) | **Not included in database backups** | Only what you copy yourself (section 2) |
| Code and migrations | GitHub (`main`) | Forever |

Check once a month: Dashboard › Database › Backups shows a backup from the last 24 hours.

## 2. Monthly manual backup (owner, ~10 minutes)

Do this on the 1st, after the monthly invoice drafts, and before any risky change (a big
migration, a bulk import). Keep the files somewhere private (encrypted drive or a private cloud
folder): they hold names, addresses, pay rates and site access notes.

1. **Database.** Dashboard › Project Settings › Database › Connection string, "Session pooler".
   With the database password (never commit or paste it anywhere shared):

   ```bash
   pg_dump "postgresql://postgres.zdmgoysqcudbzbkvxmsz:<password>@aws-0-us-east-2.pooler.supabase.com:5432/postgres" \
     --schema=public --schema=auth --no-owner --no-privileges -Fc -f kspc-$(date +%F).dump
   ```

   Use a `pg_dump` at least as new as the server (Dashboard › Database › Settings shows its version).
2. **Storage.** Download the `media` bucket with the Supabase CLI
   (`supabase storage cp -r ss:///media ./media-$(date +%F) --experimental`, after
   `supabase login` and `supabase link --project-ref zdmgoysqcudbzbkvxmsz`), or from
   Dashboard › Storage › media for a handful of files.
3. **Check the dump opens:** `pg_restore --list kspc-YYYY-MM-DD.dump | head` lists tables such
   as `"Assignment"`, `"Invoice"`, `"User"`.

## 3. Restore

**Stop first:** decide what was lost and since when. Most mistakes don't need a restore: users and
locations are deactivated not deleted, invoices voided, and the Activity page (owner) shows who
changed what, with before/after values, so a wrong edit can usually be put back by hand.

### A. Whole project back to a recent point (data loss or corruption)
1. Tell the team to stop using the app (field actions made offline will replay when they're back,
   but anything typed after the restore point is lost).
2. Dashboard › Database › Backups: pick the daily backup (or a PITR time just before the problem)
   and restore. The project is unavailable for a few minutes to an hour, depending on size.
3. Storage files are not touched by a restore. Photos uploaded after the restore point stay in
   the bucket but their rows are gone; that's harmless.
4. Sign in as the owner; check Dashboard, Jobs, Invoices and Payroll for the last days look right.
5. If invoices were created or sent in Wave after the restore point, they still exist in Wave:
   compare Wave's invoice list with the Invoices page and recreate or void as needed.

### B. One table or a few rows (from a manual dump)
1. Restore the dump into a **scratch** database, never straight into KSPC:
   a local Postgres, or a Supabase branch.
   ```bash
   createdb kspc_restore && pg_restore --no-owner -d kspc_restore kspc-YYYY-MM-DD.dump
   ```
2. Find the rows you need there, export them (`\copy (select …) to 'rows.csv' csv header`) and
   insert them into KSPC with the SQL editor, inside `begin; … commit;`. Keep ids as they were so
   links (jobs ↔ invoices ↔ visits) still match.
3. Write down what you restored and why; it won't be in the Activity log.

### C. A lost file
Copy it back into the `media` bucket at the same path (the path is stored on the row:
`Layout.imagePath`, `Issue.photoPath`, `Sop.filePath`, …), from the monthly Storage copy.

## 4. Other incidents

- **Errors on screen.** The owner's Activity page lists server errors (`AppError`) with the page and
  time; the dashboard shows a warning when there are new ones. Vercel › Logs has the full trace.
- **Bad deploy.** Vercel › Deployments › the last good one › "Promote to Production" (instant
  rollback). Then fix forward with a PR.
- **Bad migration.** Migrations are additive, so the old code keeps working on the new schema.
  Roll back the deploy if needed and write a new migration that fixes it; never edit an applied one.
- **Leaked key.** Supabase › Project Settings › API keys: create a new secret key, put it in Vercel
  (`SUPABASE_SECRET_KEY`), redeploy, then delete the old key. For Wave or Resend, rotate the token
  in that service and update Vercel the same way.
- **Someone's phone is lost.** Team › their page › Login › turn the login off (signs them out
  everywhere); turn it back on with a new password once they have a new phone.
- **Alerts stopped** (no reminders, no monthly drafts). Settings must have the app address saved,
  and in Supabase › Database › Cron the job that calls `/api/cron` should run every 5 minutes.

## 5. Restore drill (twice a year)
Restore the latest manual dump into a local Postgres (section 3B, step 1) and count rows in
`"Assignment"`, `"Invoice"` and `"User"` against the live app. A backup you haven't restored is
a hope, not a backup.
