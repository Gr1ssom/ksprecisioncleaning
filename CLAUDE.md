# KS Precision Cleaning (field ops app)

The app KS Precision Cleaning staff, managers and the owner use for check-ins, jobs, floor-plan room
maps, SOPs, inventory, Wave invoicing and payroll export.

## Stack
- Next.js 15 (App Router, server components + server actions), React 19, TypeScript, Tailwind v4.
- **Supabase only** (no Prisma, no other database layer):
  - **Auth:** Supabase Auth email + password. `@supabase/ssr` keeps the session in cookies;
    `src/middleware.ts` refreshes it and sends signed-out visitors to `/login`. Tokens are ES256: the
    middleware and `currentUser()` verify them locally with `getClaims()` (no Auth round trip per page
    or prefetch); `currentUser()` loads the profile and, below `aal2`, the person's factors from Auth in
    parallel. Turned-off people are stopped by `User.active`.
  - **Speed:** every round trip to Supabase costs 50–200 ms. Load what doesn't depend on another
    answer in one `Promise.all`, never `await` in a row. `src/app/(app)/loading.tsx` shows at once on
    every tap. `vercel.json` pins functions to `cle1` (Cleveland), next to the database (us-east-2).
  - **Data:** `supabase-js` on the server only. `admin()` in `src/lib/supabase/server.ts` uses
    `SUPABASE_SECRET_KEY`; every page and action calls `requireUser()` (role check) first. Wrap
    results in `must()` so errors are never silent. Row types live in `src/lib/types.ts`.
  - **Storage:** private `media` bucket (floor plans, issue and room photos) via `src/lib/storage.ts`;
    show images with `signedUrls()`, never public URLs.
  - Pages read on the server and mutate through server actions in `src/app/actions/` (`field.ts`
    staff, `manage.ts` manager/owner, `billing.ts` invoices and Wave). No client-side data fetching.
- Env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (sign-in only; RLS blocks
  it from data), `SUPABASE_SECRET_KEY` (server only, never `NEXT_PUBLIC_`), optional `WAVE_*`.
- Scripts: `npm run dev`, `npm run build`, `npm run lint` (warnings fail), `npm run typecheck`,
  `npm test` (Vitest, `tests/`), `npm run e2e` (Playwright smoke test against a preview, see
  `e2e/smoke.mjs`; CI runs it on previews, see Phase 5), `npm run create-owner`, `npm run demo:seed` (guarded, see below).
- CI (`.github/workflows/ci.yml`) runs typecheck, lint, unit tests and build on every PR. Business
  rules (pay weeks, overtime, geofence, permissions, task filters, dates) get a unit test; keep pure
  logic in files without `server-only` (e.g. `src/lib/tasks.ts`) or test it through `computePayroll`-style
  pure functions.

## Database (Supabase project `zdmgoysqcudbzbkvxmsz`, "KSPC", us-east-2)
- **RLS is on for every table with no policies, on purpose.** The browser never reads tables
  directly; `anon`/`authenticated` get nothing and the server uses the secret key. Every new table
  gets `ENABLE ROW LEVEL SECURITY` in the same migration. The advisor's "RLS enabled, no policy"
  notice is expected.
- **Migrations live in `supabase/migrations/`** and the Supabase GitHub integration applies new ones
  when a PR merges to `main`. Write them additive and idempotent (`IF NOT EXISTS`,
  `ON CONFLICT DO NOTHING`, guarded `DO` blocks). Test on a local Postgres first. If you apply one
  early through the Supabase MCP, rename the file to the version KSPC recorded (`list_migrations`)
  so the integration doesn't run it twice.
- Multi-step writes that must be all-or-nothing are Postgres functions called with `.rpc()`
  (`site_check_in`, `site_check_out`, `supply_pickup`, `adjust_stock`, `start_room`, `shift_clock`,
  `shift_break`). Grant them to `service_role` only.
- Sign-in extras: "Forgot password?" emails a link to `/auth/confirm` → `/reset`; `/account` lets
  anyone change their password and turn on 2-step sign-in (TOTP). Anyone with a 2-step factor must
  reach `aal2` (`currentUser()` redirects to `/login/verify`).
- `"User"` is the staff profile; its `id` is the Supabase Auth user id. Create logins with
  `auth.admin.createUser` (email confirmed), deactivate by banning the login and setting
  `active = false`. A password someone else set (new login, manager-typed or temporary) sets
  `mustChangePassword`; `currentUser()` then sends them to `/reset?first=1` until they choose their own. The first owner comes from `/setup` (works only while no users exist).
- **No hard deletes of business records.** Users and locations are deactivated, invoices voided,
  issues resolved, expenses voided, hiring papers archived. Hard deletes only for things a manager is
  editing (rooms, room-type tasks, the owner's private notes) and, because the owner asked, hours on
  the Hours page (`deleteHours`: a whole day with its breaks, or one job's time); the full deleted row
  goes into the audit log.
- `npm run demo:seed` (needs `ALLOW_DEMO_SEED=1`) loads @ks.test demo logins and data;
  `-- --clear` removes all business data. Both refuse once a real team member exists.
- Invoice numbers come from the `invoice_number_seq` sequence (column default). Never compute them.
  `Invoice.paidAt` is set when an invoice is marked paid; money "this month" follows that date.
- **Live updates:** every app table has the `app_change` statement trigger (`notify_app_change()`),
  which pings the private Realtime topic `app` with the table name only. `LiveRefresh` (in the app
  layout) hears it and calls `router.refresh()`, so pages stay current while data is still read on
  the server. New tables get the trigger in the same migration. The browser client
  (`src/lib/supabase/browser.ts`) is for that subscription only: never read data with it.
- **Audit log:** every change to hours, prices, roles/logins, invoices, stock, locations, SOPs or job
  status calls `audit()` (`src/lib/audit.ts`) with a one-line summary and `diff()` of the changed
  fields. Never put passwords, codes or keys in it. The owner reads it on the Activity page.
- Production server errors are written to `AppError` by `src/instrumentation.ts` and shown on
  Activity (and as a dashboard warning). Don't catch-and-hide errors that should land there.
- Timezone: `America/Chicago` (`APP_TZ` in `src/lib/format.ts`). Servers run in UTC: filter DATE
  columns with `today(n)`, show times with `fmtTime()`/`fmtDateTime()`, parse inputs with
  `fromLocalInput()`, local dates with `localDate()`, pay weeks with `payWeek()` (Mon–Sun, Chicago).
  Never use `new Date().getDate()`/`getDay()` for business dates.

## Time, pay and alerts (Phase 2)
- **Shift clock:** `Shift` is the working day (start/end), `Break` sits inside it. The day starts by
  itself at the first pickup or site check-in (`ensure_shift`), or with "Start my day". Job time
  (`TimeEntry`, one per job) sits inside shifts. All clock changes go through the RPCs
  (`shift_clock`, `shift_break`, `site_check_in/out`, `start_room`, `supply_pickup`), each taking
  `p_at` (when it happened on the phone).
- **Paid time** comes only from `paidSpans()` in `src/lib/worktime.ts` (pure, tested): whole shifts
  (plus job time outside a shift) when drive time is paid, otherwise job time only; unpaid breaks
  come off; overtime over 40 h per `payWeek`. Payroll, Hours, dashboards all use it. Owner rules
  live in the `Setting` table, read with `getRules()` (`src/lib/settings.ts`), edited in Settings.
- **One person per job** (no crews for now). Staff can't check in on an open shift; they ask for it
  (`ShiftClaim`) and a manager approves. Time off (`TimeOff`) and weekly `Availability` feed
  `clashes()`, shown to managers on the job page.
- **Offline:** field actions (check-in/out, ticks, room timers, shift clock, breaks) go through
  `fieldOp()` (`src/lib/offline.ts`) → `/api/field` → `runFieldOp()` (`src/lib/fieldOps.ts`). Each
  has an id (`FieldOp` table: applied once) and the phone's time (clamped to 7 days). New field
  actions must be added there, not as plain server actions. The service worker keeps field pages
  for offline use and is cleared on the sign-in page.
- **Notifications:** `notify(userIds, {kind, title, body, url, dedupe})` (`src/lib/notify.ts`) writes
  the in-app inbox (`/notifications`, the bell) and sends phone push (Web Push; keys made by the app
  and kept in `AppSecret`, server only). It never throws. Scheduled alerts (reminders 30 min before,
  "not checked in", 12-hour days) run from `/api/cron`, which `pg_cron` calls every 5 minutes with
  a key stored only in the database; it does nothing until the owner saves the app address in
  Settings (so preview databases stay quiet). Use a `dedupe` key for anything that can repeat.
- **Trips and miles:** a working day is a round trip: supply pickup (starts the shift) → check in at
  the client → check out → supply drop-off (`supply_dropoff` RPC: returns unused supplies, ends the
  shift; refused while checked in at a job). Miles = straight-line miles between a person's check-ins
  per Chicago day (`mileageByDay`), unless a manager entered the day's miles on Hours (`Shift.miles`,
  wins for that day). Say "straight-line", never claim it's driven distance.
- **Pay types:** `User.payType` W2 or 1099. W-2: overtime 1.5× over 40 h/week, mileage paid. 1099
  contractors: no overtime, no mileage pay, paid as a vendor (Payroll lists them apart, with pay this
  year against the 1099-NEC threshold `NEC_THRESHOLD`). `MO_MIN_WAGE` is a warning, never enforced.
- **Rate history:** `PayRate` (LABOR per person, MILEAGE company-wide), each from `effectiveFrom`.
  Pay uses the rate in force each day (`rateOn`, `labourPay`, `mileage` in `src/lib/rates.ts`, pure,
  tested); write rates only through `recordRate()` (`src/lib/payRates.ts`, audited). `User.hourlyRate`
  and the `mileageRate` setting are "the rate today". Edited on Payroll → Pay rates (owner).

## Quality and clients (Phase 3)
- **Inspections:** a manager scores each room of a job on its floor plan (`/jobs/[id]/inspect`):
  `Inspection` (one per job, keeps `cleanerId`/`locationId` as on the day) + `InspectionRoom`
  (PASS / TOUCH_UP / FAIL, note, photo). Scores and roll-ups come only from `src/lib/quality.ts`
  (pure, tested): pass 100, touch-up 60, fail 0; ratings 5★ = 100, 1★ = 0; Reports shows them by
  cleaner and location.
- **Re-cleans:** `createFollowUp()` (`src/lib/followUps.ts`) makes a job at the same location with
  `followUpOfId` / `inspectionId` / `issueId`, `noCharge = true` by default. `noCharge` visits are
  never invoiced and earn $0 in reports; every unbilled-visit query filters them out.
- **Client links without login:** `/r/<token>` (one visit report, `VisitReport.token`) and
  `/c/<token>` (a client's portal, `Client.portalToken`, the owner can rotate it). They live in
  `src/app/(public)` and are listed in `PUBLIC` in `src/middleware.ts`. Read them only through
  `loadReport()` / `loadPortal()` (`src/lib/clientReports.ts`), which return that visit or client
  and nothing else; photos as signed URLs. `submitFeedback` (`src/app/actions/public.ts`) is the one
  action without `requireUser`: the token is its key. Ratings ≤ 2 open a CLIENT issue and alert managers.
- **Email:** `src/lib/email.ts` sends through Resend only when `RESEND_API_KEY` and `EMAIL_FROM` are
  set; otherwise screens offer "Copy link" / "Text link" (`ShareLink`) and say email isn't set up.
  Visit reports go out after check-out (`afterCheckOut()` in `runFieldOp`) only for clients with
  reports turned on; it never fails the check-out.
- **Billing:** invoices are made only by the `bill_visits` RPC (invoice + visit links in one
  transaction; refuses visits billed meanwhile). Lines come from `invoiceLines()` (`src/lib/billing.ts`).
  On the 1st (Chicago) `/api/cron` makes one draft per client for visits before that month
  (`createMonthlyDrafts`, claimed once per month in `BillingRun`); the Invoices page has the same
  button. About hourly the cron marks SENT invoices PAID when Wave says so (`syncWavePaid`), audited as
  `auto.*` (shown as "Automatic" on Activity).
- **Job templates:** `Location.jobTemplate` (read with `parseTemplate()`): service, usual start/end,
  usual cleaner, checklist, notes. New job fills in from it.

## Running the business (Phase 4)
- **Recurring series:** `JobSeries` rules: daily (every N days), weekly (every N weeks on chosen
  weekdays `daysOfWeek`, e.g. Mon–Fri or Mon/Wed/Fri; none = the start weekday; weeks run Mon–Sun from
  the start week), monthly on the nth / last weekday or on a day of the month (`monthday`, short months
  use their last day), every N months. Ends never, on `endDate` or after `maxVisits` (counted from the
  start; skipped visits count, `pauses` don't). `pauses` are date ranges with no visits (series page).
  The form's repeat fields (`RepeatFields`) are read on both sides by `parseRepeat()`; quick choices
  are `REPEAT_CHOICES`. Dates come only from `seriesDates()` in `src/lib/series.ts`
  (pure, tested). Visits are `Assignment` rows with `seriesId` + `seriesDate` (the slot; unique), made
  8 weeks ahead by `topUpSeries()` on create and once a Chicago day from `/api/cron`. Editing a series
  (`saveSeries` → `replanSeries()`) changes every future visit that still follows it; a visit edited
  on its own gets `detached = true` and is left alone. Skip = that visit cancelled (slot kept). Future
  never-started visits a series no longer has are placeholders and are removed; anything touched
  (check-in, time, briefing, request) is cancelled instead. "Repeats" on the new-job form makes a series; on a one-off job's edit form ("Make repeating" on
  the job page) it turns that job into the series' first visit (`saveSeries` with the job `id`; linked
  as `detached` when the rule doesn't land on its date).
- **Job length:** `estimatesFor()` (`src/lib/estimates.ts`) → `estimateMinutes()` (`src/lib/estimate.ts`,
  pure): median of the last 10 closed visits at that location + service (job time, else room timers),
  else the floor plan's task minutes. It drives card end times, `loadHours()` for week hours and
  overtime, and `overbooked()` (estimated day vs availability, 8 h when none is set).
- **Who fits a job:** `suggestPeople()` (`src/lib/suggest.ts`) → `rankPeople()` (`src/lib/schedule.ts`,
  pure): staff and trainers in scope, ranked on time off, availability, overlaps, projected week hours
  and straight-line miles from their other jobs that day. Shown on the job page ("Assign") and on the
  new-job form ("Who's free?").
- **Route:** `/jobs/route` is a person's day in order with one free Google Maps "Directions for the
  day" link (`directionsUrl()`, up to 10 stops, no API key). Field roles see only their own day.
- **Supplies per job:** a pickup can name a job (`supply_pickup` `p_assignment`; `StockMovement.assignmentId`).
  Supply cost = −delta × `Supply.unitCost` and shows on the job, in Reports margins and per client in Trends.
- **Purchase orders:** `PurchaseOrder` + `PurchaseOrderLine`, one DRAFT per pickup location.
  `reorderCheck()` (`src/lib/purchasing.ts`, never throws) runs after pickups and stock changes and
  daily: `reorder_low_stock` adds items at or below their reorder point (stocked there, not already on
  an open order) and the owner is told once per draft (dedupe `po:<id>`). Draft → Ordered → Received
  (`receive_purchase_order` adds the stock in one transaction) or Cancelled; all audited.
- **Owner figures** (`src/lib/ownerFigures.ts`, owner only): Trends (`/reports/trends`) week by week:
  revenue = invoices sent or paid by issue date, labour = paidSpans × rate with overtime 1.5×
  (`weeklyLabour()`), labour %, on-time arrival (first check-in within the late grace), people working,
  quality (Phase 3 scores) and margin per client. People (`/reports/people`): pay, overtime, on time,
  room time vs usual, issues reported, quality and client rating per person. Charts are inline SVG
  (`Chart` in `src/components/Chart.tsx`, no library): black and grey, one axis each, several styles
  per chart (bar, rows, stacked, line, area, pie, donut) remembered per chart, inside a `ChartArea`
  (`src/components/ChartToggle.tsx`) whose "Hide charts" switch is remembered per page; tables stay.

## Clients and training (Phase 5)
- **Client requests:** on their portal (`/c/<token>`) a client asks for a visit or a quote
  (`ClientRequest`, `submitRequest`, max 5 a day, validated by `parseRequest()` in
  `src/lib/clientRequestRules.ts`, pure, tested). Managers answer on Requests: "Send quote" (price,
  date, repeat; emailed when email is set up, else a portal link to share), "Book now", or close.
  The client accepts or declines a quote on the portal. Booking goes only through `bookRequest()`
  (`src/lib/requestBooking.ts`): it claims the request first (no double booking), books through
  `bookVisit()` (`src/lib/booking.ts`, template usual cleaner or an open shift; a repeat makes a
  series), and sets the client's price only when they had none (`priceAction()`: never overwrites).
- **Pay online:** unpaid invoices on the portal show "Pay" (Wave's invoice page, `viewUrl`). Wave
  marks them paid; the hourly cron sync picks that up. No card data touches the app.
- **Onboarding:** `OnboardingStep` (edited in Settings, removed = `active = false`) and
  `OnboardingDone` per person. The hire ticks steps on their dashboard; managers (and trainers, for
  staff) on Team and Training. Progress from `onboardingProgress()`.
- **Training sign-offs:** `TrainingSignoff` per person and location (or SOP), by a trainer or
  manager in scope (`/team/training`, the person's Team page); taken back = `revokedAt`, never
  deleted. Owner setting `trainingRule` (Settings): off / prefer (default: "Who's free?" ranks
  signed-off staff first) / require (staff can't be given, ask for, or be approved for a job at a
  location they aren't signed off for; open-shift alerts skip them). Rules in
  `src/lib/trainingRules.ts` (pure, tested); checks through `trainingProblem()` / `trainedFor()`
  (`src/lib/training.ts`) on every path that puts a person on a job. Only STAFF are held to it.
- **SOP quizzes:** `Sop.quiz` (typed in the SOP form as text, `parseQuiz()`), attempts in
  `QuizAttempt`. Passing (80%, rounded up, `gradeQuiz()`) marks the SOP read for that version and
  signs it off; an SOP with a quiz can't be marked read without passing.
- **Browser smoke test:** `.github/workflows/e2e.yml` runs `e2e/smoke.mjs` against each successful
  preview deployment, once the `E2E_PASSWORD` secret and test logins are added (it skips until then).
  New pages go into `PAGES`/`MIN` there.
- **Backups:** `docs/RUNBOOK.md` (what Supabase backs up, the monthly manual dump of the database
  and the `media` bucket, restores, incidents).

## Money and people (v1.10)
- **Expenses** (`/expenses`, owner, More): `Expense` rows (category, vendor, amount, receipt photo,
  "repeats monthly" copied forward with one tap), voided not deleted. The page also shows cash flow
  (invoices paid by `paidAt` vs expenses, `cashFlow()` in `src/lib/money.ts`) and overdue invoices.
- **Receipts** (`/receipts`, everyone; Inventory tab for managers): photo or PDF, store, date, total,
  optional items (`Receipt.lines`, linked to `Supply`). Staff submit; the owner approves (booked as an
  `Expense` with `receiptId`) or rejects, and marks pay-backs paid. Owner receipts are approved at
  once. A manager or owner can put linked items into stock (`adjust_stock` reason RECEIPT, updates
  `Supply.unitCost`). Receipts aren't read automatically (no OCR); don't claim they are.
- **Team member page:** owner-only private notes (`TeamNote`) and hiring paperwork (`HiringDoc`,
  files in `media/hr/<userId>/`, archived never deleted, they hold SSNs); performance reviews
  (`PerformanceReview`, owner or a manager who can manage the person; optional file; "shared" ones
  show on the person's My account).
- **Hiring checklist** (`src/lib/hiring.ts`, pure, tested): Missouri W-2 (I-9 in 3 business days,
  W-4, MO W-4, new-hire report in 20 days, offer letter, handbook/HazCom acknowledgement …) vs 1099
  (W-9, contractor agreement, insurance …). Shown as a checklist, never as legal advice; deadlines
  count from `User.startDate`.
- **Client flags:** `Client.smoking`, `pets`, `petNotes`, shown with `HomeFlags` on the client, the
  location, the job and the check-in card.
- **Invoice PDF:** `src/lib/invoicePdf.ts` (dependency-free writer, tested), `/invoices/[id]/pdf`
  (managers, client scope) and `/c/<token>/invoices/<id>/pdf` (portal, that client's sent/paid only).

## Quotes (v1.13)
- **Quote calculator** (`/quotes`, Clients section, managers): price = work minutes × `hourlyRate`, never
  below `minimum`; minutes = base + per bedroom / full bath / half bath + per 1,000 sq ft, times the
  service's `ServiceType.quoteMultiplier` (deep 1.5, maintenance 0.85). Frequency discount comes off
  the clean, add-ons (`QuoteAddon`) at full price. All maths in `priceQuote()` (`src/lib/quote.ts`,
  pure, tested); owner rules in the `quoteRules` setting (`getQuoteRules()`, edited on `/quotes/settings`).
  `saveQuote` always recomputes on the server; only drafts can be edited.
- `Quote` (number `Q-` from `quote_number_seq`, never computed) for a client/location or a prospect
  (name/email/phone/address). Sent → the customer opens `/q/<token>` (public, in `PUBLIC`), downloads
  the branded PDF (`quotePdf()` in `src/lib/quotePdf.ts`, shares the invoice PDF writer, serif "KS"
  lockup) and accepts or declines (`answerQuote`, token is the key). Accepting sets the client's
  price only when they had none (`priceAction()`) and alerts managers; then "Book" opens New job.
  Expired = past `validUntil` and unanswered (`quoteState()`).
- **Laser check:** `Location` keeps `bedrooms`, `fullBaths`, `halfBaths`, `sqft` and, when measured on site
  with the laser, `sqftMeasuredAt`/`sqftMeasuredById` (location page "Home size", `saveHomeSize`). An
  estimate never overwrites a laser measurement. A measurement further than `sqftTolerance`% from a
  sent/accepted quote's estimate (`sqftCheck()`) shows a re-quote banner on the location and the quote.
- **Public quote page** `/get-quote` (in `PUBLIC`; indexable, meant to be linked from the website): anyone
  enters their home and sees a price range (`quoteRange()`: the size ± the laser tolerance, to $5).
  `requestWebQuote` (`src/app/actions/webQuote.ts`, no `requireUser`) recomputes the price on the server
  and saves a DRAFT `Quote` with `source = 'WEB'`, then alerts managers. A hidden honeypot field and limits
  (3 a day per email/phone, 60 a day in all) keep spam out. The owner turns it off in Quote prices
  (`publicEnabled`). Nothing binding is shown: a manager checks, edits and sends the quote.

## My day and leads (v1.14)
- **My day** (`/my-day`, everyone; a tab of Dashboard for managers): a personal board (to-dos, calendar,
  meds, food, water, countdowns, journal with search, monthly goals, brain dump, weather, moon) in
  `PersonalBoard` (one JSON document per person, `cleanBoard()` in `src/lib/myday.ts`, pure, tested). It is
  private: `saveBoard` writes only the session's own row and nobody else (owner included) reads it, so it
  has **no `app_change` trigger on purpose**. The calendar shows the person's jobs (managers: jobs in scope);
  managers and the owner also see the week's money, invoices, leads and (owner) pay this week. Weather is
  Open-Meteo (free, no key, `src/lib/weather.ts`), the whole day 4am to midnight, for Sullivan, MO
  (`HOME_PLACE`) unless the person picks another town. Water: five tap sections per tumbler (`tapWater()`),
  animated in CSS (`.water-*`, still with reduced motion). Grids use container queries (`@container`).
- **Leads** (`/leads`, managers, Clients section): `Lead` (NEW → CONTACTED → WALKTHROUGH → QUOTED → WON /
  LOST, closed never deleted, audited) from a manager, a public quote (`/get-quote` adds one, source
  WEB_QUOTE) or a post found online. "Make a quote" opens New quote with `?leadId`.
- **Lead scan** (`src/lib/leadScan.ts`): once a Chicago day `/api/cron` runs `runLeadScan()` after its reply
  (also "Scan now"): Claude with web search looks for PUBLIC posts (Facebook public posts/groups, Reddit,
  Nextdoor, Craigslist, local boards) within the owner's range (`leadScan` setting: areas as ZIPs/towns,
  `radius` miles, default 25 around 63080 Sullivan and 65453 Cuba). Results go into `LeadFind` (one row
  per link, `parseScanReply()`/`cleanLink()`), managers are alerted, and they save or dismiss each. It
  never logs in or scrapes; private Facebook groups can't be reached (add those leads by hand with the link).
  Needs `ANTHROPIC_API_KEY`; without it the scan records a note and finds nothing. Never throws.

- **Look (whole app):** `User.look` ("classic" or "halloween"), set on My account or My day with `LookToggle`
  (`setLook`, own row only). The app layout puts `.theme-halloween` on its wrapper (`data-look`), which
  re-points the colour variables (ink, paper, surface, brand, slate) for every page; text pairs meet WCAG AA.
  Style by variables, never by checking the look in a component.
- **How often we clean (Clients page):** each client card shows its locations' repeating series (`ClientSchedule`)
  with a quick "How often / Starting" form (`changeFrequency`: only the rule and start change, then
  `replanSeries()`), or a short form to start one (`saveSeries` with `returnTo`). Same rules and audit as Jobs → Series.

- **Reschedule:** a work order that hasn't started (SCHEDULED, no check-in) moves from its page ("Reschedule":
  next day / 1 or 2 weeks later in one tap, or any date and time) through `rescheduleJob` (`src/app/actions/plan.ts`):
  same person, same length unless an end is given (`movedEnd()`), rules in `src/lib/reschedule.ts` (pure, tested),
  a series visit becomes `detached`, the cleaner is told, audited as `job.reschedule`. Reminders are keyed on the
  work order's date and time, so a moved one is reminded again. On the week schedule managers drag a card to
  another day, or tap its Move button and then "Move here" (phones); `MoveBoard` calls `moveToDay` (same time,
  same cleaner) and offers Undo. Both paths share `moveWorkOrder()` in `plan.ts`.

## Monthly client schedules (v1.18)
- **Client side:** `/c/<token>/schedule/<yyyy-mm>` (portal token, no sign-in; linked from the portal's
  Upcoming section) shows the client's visits that month on a calendar. They tap "Looks good", leave a
  note, or "Change date" on a visit and pick an open date and time. Nothing moves until a manager accepts.
  `answerSchedule` (`src/app/actions/public.ts`, token is the key) re-checks every pick on the server.
- **"Free" means the visit's cleaner is free** (one person per job): no time off (approved or asked
  for), works that weekday, inside their weekly hours (7am–9pm when none set), no overlapping work
  order; open shifts are free when anyone in the field who may work that location is. Never a date the
  location already has another visit, never before tomorrow, only inside that month. All rules are in
  `src/lib/monthSchedule.ts` (pure, tested); data in `src/lib/monthScheduleData.ts`
  (`loadClientMonth`, `slotRulesFor`, `loadPortalMonth`). The client sees open times only, never why
  a slot is taken or who works it.
- `ScheduleNotice` (one per client per month: sent when/to whom, status SENT → CONFIRMED / CHANGES →
  REVIEWED, the client's note) and `ScheduleChange` (a picked move: PENDING → ACCEPTED / DECLINED, or
  WITHDRAWN when a newer answer replaces it; at most one PENDING per visit, unique index).
- **Managers:** Work orders → Client months (`/jobs/months`): per client the status, note and picked
  dates with Accept / Decline (`decideScheduleChange` in `plan.ts`: claims the change, checks the slot
  is still free, then moves through `moveWorkOrder()`, so it is audited and the cleaner is told), share
  or email the link, "Mark as sent", "Mark reviewed". The client is emailed each decision when email is set up.
- **On the 1st** `/api/cron` runs `sendMonthlySchedules()` when the `scheduleAutoSend` setting is on
  (off by default; switched on that page, audited): each client with visits that month and nothing sent
  yet is emailed once. Without an email sender, managers get one alert to share the links by hand.

## Roles
- `STAFF` < `TRAINER` < `MANAGER` < `OWNER` (`src/lib/session.ts`). Use `isLead()` (manager, owner)
  and `isField()` (staff, trainer) instead of comparing to `"STAFF"`. Pages call
  `requireUser("MANAGER")` etc.; server actions check again themselves. Never rely on hiding a link.
- Trainer: everything staff do, plus the schedule, locations and job room maps of the people they
  train (read-only) and writing SOPs. Managers: scheduling, locations, floor plans, inventory, time
  approval, clients, invoices, revenue, and managing staff and trainers. Owner only: payroll, pay
  rates, labour cost and profit, and managing managers/owners.
- **Scope** (`UserScope`, set on a person's Team page): the clients and/or locations someone is
  limited to; no rows = no limit, owners are never limited. Managers and trainers see and change
  only what is in scope; staff can only be given, or claim, jobs in scope. Rules are in
  `src/lib/scopeRules.ts`; `src/lib/access.ts` has the checks (`scopeOf`, `visibleLocationIds`,
  `visibleClientIds`, `canOpenJob`, `canWorkJob`, `requireLocation`). **Every page or action that
  reads or changes a location, client, job, hours, invoice or SOP must go through them.**
- **Site privacy:** staff open a location only while they have a job there today or later (or one in
  progress). Access notes (key box, alarm) show to field roles only on the day of their own job or
  while on site (`showAccessNotes()`), so a code can't be looked up afterwards. Keep this rule on any
  new screen that shows `accessNotes`.
- Open shifts: people ask (`ShiftClaim`) and a manager approves (see Phase 2). Someone limited by
  scope can only ask for shifts at their places, and a limited manager decides only their own.
- Team management rules live in `src/lib/team.ts` (`canManage`, `assignableRoles`, `ACCESS_MATRIX`,
  shown on the Team page). Nobody changes their own access level, scope or login status; the
  last active owner can't be demoted, turned off or removed. "Remove" deletes only people with no
  work history; anyone with history is turned off instead (login banned, `active = false`) so
  payroll and job records stay intact.
- Navigation lives in `src/lib/nav.ts`. Staff get a short flat list. Managers and the owner get nine
  sidebar entries; related pages share one entry and switch with tabs (`SectionTabs`, rendered by
  the app layout): Clients | Locations | SOPs, Hours | Requests | Time off | Payroll, and More
  (Reports | Activity | Issues | Alerts | Settings | My account). The bell (unread alerts) sits in
  the phone top bar and the sidebar footer. Jobs (Schedule | Series | Client months | Route), Inventory (Stock |
  Orders) and Team (Team | Training) are sections for managers; trainers get Training in their list; More also has Trends and People for the owner. A new page goes into the section it belongs to, with the lowest
  role that may see it, and the page itself must call `requireUser` with that same role. Add a new
  top-level entry only when nothing fits.

## Integrations
- **Wave Accounting** (`src/lib/wave.ts`): public GraphQL API. Invoices are created, approved and
  emailed through Wave (`customerCreate`, `invoiceCreate`, `invoiceApprove`, `invoiceSend`). Needs
  `WAVE_ACCESS_TOKEN`, `WAVE_BUSINESS_ID` and `WAVE_PRODUCT_ID` or `WAVE_INCOME_ACCOUNT_ID`. Errors
  are stored on the invoice (`waveError`) and shown, never thrown at the user.
- **Wave Payroll has no public API.** Payroll is a CSV export (`/payroll/export`) of regular and
  overtime hours per employee to enter in Wave. Don't claim it syncs.
- Geofence coordinates come from the US Census geocoder (`src/app/actions/geocode.ts`, free, no key)
  or the manager's phone on site (`GeoFields`).
- Photos go through `PhotoInput` (`src/components/PhotoInput.tsx`), which shrinks them to a
  ~1600 px JPEG on the phone before upload. Never upload a raw camera file.
- GPS check-ins use the browser Geolocation API (`src/components/GeoForm.tsx`). A check-in without
  GPS still saves and is flagged; distance is checked against the site's geofence (`src/lib/geo.ts`).
- **Anthropic API** (optional `ANTHROPIC_API_KEY`, server only): used only by the Safety Data Sheet
  lookup (`src/lib/sds.ts`), plain `fetch` to `/v1/messages` with the server-side web search tool, no
  SDK. Without the key the lookup records "not found" and the page offers a web search and manual attach.

## Pricing
- Billing is **per visit**. Every job (`Assignment`) has a `ServiceType` (Standard clean, Deep clean,
  Maintenance clean, and any the owner adds in Settings). Each client has its own price per service
  type in `ClientRate`. There is no per-location price.
- Read prices through `rateBook()` in `src/lib/pricing.ts`. A missing rate means "not priced": show
  it as such and keep the visit out of invoices (never bill it at $0).
- Invoice lines snapshot the price when the invoice is created (`Invoice.lines`), so changing a rate
  later doesn't change old invoices.
- Service types are retired (`active = false`), not deleted, so old jobs keep their label.

## SOPs
- An SOP applies to the whole company, one client (`clientId`, every location of theirs) or one
  location (`locationId`); `sopApplies()` in `src/lib/sops.ts` is the rule. Its content is any mix
  of typed steps (`body`), a link (`linkUrl`, usually Google Drive) and an uploaded file
  (`filePath` in the `media` bucket, opened through `signedUrls()`).
- Add and edit through `SopForm`; show with `SopContent`. Google Drive is link-only (paste the share
  link): there is no Drive API connection, so don't claim files sync or that access is checked.
- Typed steps are tick rows (`SopChecklist`, shown when the page passes `checks` to `SopContent`).
  Ticks are `SopCheck` rows per person, SOP version, step and Chicago day (a fresh list each day),
  saved through the field ops `setSopStep` / `clearSop` so they work offline; the server applies
  the same who-may-read rules as the SOPs page. Steps are `sopSteps(body)` (`src/lib/sops.ts`).
- A client and its locations can be created on one form (Clients page). Locations added there are
  geocoded from the address on save (`src/lib/geocode.ts`), best effort.

## Safety Data Sheets
- `/sds` (everyone signed in: OSHA HazCom says staff must have ready access) lists `SafetySheet`s
  A–Z, plus every inventory item without one ("No SDS yet"). One active sheet per item; replacing or
  archiving sets `archivedAt` (never deleted). Managers add, replace, archive and retry
  (`src/app/actions/sds.ts`), all audited.
- Adding or renaming an inventory item (`saveSupply`) calls `queueSdsLookup()`: a SEARCHING row now,
  then `after()` the response `runSdsLookup()` → `findSds()` asks Claude (web search) for the
  manufacturer's SDS PDF, downloads it (public hosts only, 15 s, 10 MB, must start with `%PDF-`) and
  stores a copy under `sds/` in `media`, keeping the source `url`. Any failure = NOT_FOUND with a
  note; it never throws. A sheet attached by hand is never replaced automatically. Pure rules
  (reply parsing, PDF check, search link, page state) are in `src/lib/sdsRules.ts` (tested).
- A found PDF is trusted to be the right product; managers check it and replace it if not.

## Acknowledging what is new on a job
- When the assigned person begins a job, anything new for them at that site must be acknowledged
  before the room map unlocks: SOPs added or changed (`SopAck` per version) and tasks added to rooms
  (`Briefing` panel inside `RoomMap`, field op `ackBriefing`, one `JobBriefing` row per job and person).
- Each room asks again when they start it: tasks they have not acknowledged for that room
  (`TaskAck` per person, room and label) are listed, and "Got it, start this room" sends
  `startRoom` with `ack: true`. On a first visit that is every task; afterwards only what was
  added. Removing a task asks nothing.
- Both are field ops, so they work offline and replay in order. The server enforces them on
  `startRoom` (`roomGate` in `src/lib/fieldOps.ts`); the UI mirrors it with local state. Rules are
  in `src/lib/briefingRules.ts`, loading in `src/lib/briefing.ts`. Managers helping on someone
  else's job are not held up.
- **Room notes:** whoever works a job (or a manager of it) can leave notes on any room (`RoomNote`:
  room, job, person, text, field op `addRoomNote`, offline-capable with a client id). Notes stay with
  the room: the job's room panel shows this visit's notes and the last 5 from earlier visits, the
  room report counts them, and managers see recent ones on the location page. Internal only: never
  on client links.
- The job's room map is also the report: per room it shows start and stop times, time against usual,
  task ticks with their time, and when tasks were acknowledged (`RoomLog`, "Room report" table).

## Floor plans and room timers
- A `Layout` belongs to a location; `Room`s are polygons in **percent of the canvas** (`points`).
- A room's checklist = common tasks for its `type` (`RoomTypeTask`) + its own `customTasks`
  (`src/lib/rooms.ts`). Keep both sources when showing tasks.
- Tasks are `{label, serviceTypeIds, minutes}`. Empty `serviceTypeIds` = every visit; otherwise only
  jobs of those services show it (`appliesTo()`). Minutes feed the room estimate.
- `Room.sortOrder` is the cleaning route. The job map numbers rooms in that order and suggests the
  next unfinished one.
- `RoomSession` is the start/stop timer (`start_room` function). One open session per person per
  job: starting a room closes the previous one, checking out closes all. Reports and "usual time"
  read closed sessions only (`src/lib/reports.ts`).
- Editor (`LayoutEditor.tsx`): snapping, undo/redo, zoom via `ZoomPan`. Plan images upload to
  Storage on save.

## Workflow
- Changes reach `main` only through pull requests. Don't commit or push to `main` directly.
- **Branch names say what the branch does.** Never open a PR from an auto-assigned name like
  `claude/keen-babbage-lpfpty`. If the session started on one, create the typed branch below and push
  there instead (this is the owner's standing permission to do so):
  - `claude/feature/<name>`: a new feature.
  - `claude/fix/<name>`: a hotfix for something broken.
  - `claude/change/<name>`: updating or changing something that already exists.
  - `claude/remove/<name>`: removing a feature or code.
  - `claude/audit/<name>`: auditing or reviewing a PR branch or part of the app.

  `<name>` is short kebab-case (`claude/fix/geofence-accuracy`).
- **Fewer, bigger PRs.** The owner prefers speed: group related work (several features, fixes and
  changes asked for in a sitting) into one substantive PR, named for its main purpose. Don't split
  work into one PR per feature. Once a PR is merged or closed, its branch is done; new work starts a
  new branch from `main`.
- After opening a PR, watch it with `subscribe_pr_activity` without being asked.
- Every PR bumps `version` in `package.json` (shown in the sidebar as `vX.Y.Z`): the middle number
  for a new feature (1.2.0 → 1.3.0), the last for everything else (1.2.0 → 1.2.1). The first number
  changes only when the owner says so.
- If two PRs must be open at once, stack them (start the second from the first, next version up)
  and say the merge order in each description.
- Before a PR: `npm run typecheck`, `npm run lint`, `npm run build` all pass.

## Brand (KS Precision Cleaning LLC logo)
- Black and white. The logo is `src/components/Logo.tsx` (`full` or `mark`), drawn in
  `currentColor`; never use a raster copy in the app. App icons are in `public/` (PNG + maskable).
- `ink` / `paper` are the brand pair and swap in dark mode. Titles and big numbers use the serif
  (`font-serif`, Playfair Display, like "KS"); everything else Montserrat. Small labels use the
  `eyebrow` style (wide-tracked caps, like "RESIDENTIAL | COMMERCIAL"). Thin `rule` lines echo the
  logo's lines. Icons are Lucide, monochrome; no emoji in the UI.
- Colour is for meaning only: status badges, the floor-plan states, money tones.

## Phone first (staff and managers work almost only on phones)
- The app installs to the home screen (manifest, Apple web-app meta, service worker with an offline
  page). Keep `viewportFit: cover` and the `pt-safe`/`pb-safe` safe-area padding on fixed bars.
- Tap targets are at least 44px on phones: use `btn-*`, `input`, `chip`; checklist rows are
  `min-h-12`. Inputs are 16px on phones so iOS doesn't zoom. Compact sizes only from `md:` up.
- The bottom tab bar holds four essentials (staff: Locations fourth; managers and owner: Clients)
  + More, a sheet with every other page for the role, one tap each.
- Run the tap audit (every interactive element ≥ 40px, no sideways scroll at 390px) on screens you
  change, for staff and manager.

## Design rules
- **Dark mode: never put dark text on a dark background.** Dark mode works by mirroring the slate
  scale in `src/app/globals.css`, so `text-slate-*`, `bg-slate-*` and `border-slate-*` flip on their
  own. Cards and panels use `bg-surface` (or the `.card` class), **never `bg-white`**.
- Tinted chips and banners (`bg-amber-50 text-amber-800`, `bg-emerald-100 text-emerald-700`) stay
  light in both themes, so their text must be a fixed dark tint, never `text-slate-*` (which turns
  light in dark mode).
- Text on the floor plan (room labels) sits on a white label with explicit dark text.
- Buttons use the classes in `globals.css`: `btn-primary` (ink) for the one main action on a
  screen, `btn-secondary` for the rest, `btn-success` for start/check-in style actions,
  `btn-danger` for check-out, stop and destructive confirms. Don't hand-roll button colours.
- Status colours come from `Badge` in `src/components/ui.tsx`. The same status is the same colour
  everywhere; add new statuses there.
- Pages start with `PageHeader` (`src/components/ui.tsx`).

## Wording
- Each visit at a client's place (an `Assignment`) is a **work order** on screen ("New work order", "Work
  orders" in the nav, "Orders" on the phone tab bar). Code, tables and URLs keep `job`/`Assignment`/`/jobs`.
- Sentence case for titles and buttons. One word per action where it reads naturally ("Save",
  "Add", "Approve"). Errors say what failed and what to do next.

## Showing changes
- Whenever a screen changes, show the owner screenshots of each affected page: light and dark mode,
  and phone width (390px) when layout changed; old-vs-new side by side once `main` exists.
- Take them with Playwright against a build pointed at a project loaded with `npm run demo:seed`,
  and say they use sample data.
