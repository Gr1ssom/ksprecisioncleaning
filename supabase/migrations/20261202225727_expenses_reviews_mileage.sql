-- Expenses, owner notes and performance reviews on team members, the supply round trip
-- (pickup → client → drop-off) with miles, W-2 / 1099 pay types, labour and mileage rate
-- history, and SOP step check-offs. Additive and idempotent.

-- 1. Drop-off check-in: the end of a trip, back at the supply location. It ends the day.
ALTER TYPE "CheckinType" ADD VALUE IF NOT EXISTS 'SUPPLY_DROPOFF';

-- 2. Pay type: W-2 employees get mileage pay, 1099 contractors don't.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "payType" TEXT NOT NULL DEFAULT 'W2';
DO $$ BEGIN
  ALTER TABLE "User" ADD CONSTRAINT "User_payType_check" CHECK ("payType" IN ('W2', '1099'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. Miles a manager entered for a day (odometer or map), used instead of the straight-line figure.
ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "miles" NUMERIC(8,1) CHECK ("miles" IS NULL OR "miles" >= 0);

-- 4. Rate history. LABOR rows belong to one person; MILEAGE rows (no person) are the company rate.
--    The rate on a day is the latest row whose effectiveFrom is on or before it.
CREATE TABLE IF NOT EXISTS "PayRate" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('LABOR', 'MILEAGE')),
  "userId" TEXT REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "rate" NUMERIC(10,4) NOT NULL CHECK ("rate" >= 0),
  "effectiveFrom" DATE NOT NULL,
  "note" TEXT,
  "createdById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "PayRate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PayRate_owner" CHECK (("kind" = 'LABOR') = ("userId" IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "PayRate_labor_day" ON "PayRate"("userId", "effectiveFrom") WHERE "kind" = 'LABOR';
CREATE UNIQUE INDEX IF NOT EXISTS "PayRate_mileage_day" ON "PayRate"("effectiveFrom") WHERE "kind" = 'MILEAGE';
ALTER TABLE "PayRate" ENABLE ROW LEVEL SECURITY;

-- Everyone's current pay rate starts the history (from the day they were added).
INSERT INTO "PayRate" ("kind", "userId", "rate", "effectiveFrom", "note")
SELECT 'LABOR', u."id", u."hourlyRate", (u."createdAt" AT TIME ZONE 'America/Chicago')::date, 'Starting rate'
FROM "User" u
WHERE NOT EXISTS (SELECT 1 FROM "PayRate" p WHERE p."kind" = 'LABOR' AND p."userId" = u."id");

-- Mileage pay is $0.76 a mile for W-2 employees.
INSERT INTO "PayRate" ("kind", "rate", "effectiveFrom", "note")
SELECT 'MILEAGE', 0.76, DATE '2026-01-01', 'Starting rate'
WHERE NOT EXISTS (SELECT 1 FROM "PayRate" WHERE "kind" = 'MILEAGE');
INSERT INTO "Setting" ("key", "value", "updatedAt") VALUES ('mileageRate', '0.76'::jsonb, now())
ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = now();

-- 5. Expenses (rent, utilities, fuel …). Owner only. Removed = voided, never deleted.
CREATE TABLE IF NOT EXISTS "Expense" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "date" DATE NOT NULL,
  "category" TEXT NOT NULL,
  "vendor" TEXT,
  "amount" NUMERIC(12,2) NOT NULL CHECK ("amount" >= 0),
  "note" TEXT,
  "monthly" BOOLEAN NOT NULL DEFAULT false,
  "receiptPath" TEXT,
  "receiptName" TEXT,
  "createdById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "voidedAt" TIMESTAMPTZ,
  CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Expense_date_idx" ON "Expense"("date") WHERE "voidedAt" IS NULL;
ALTER TABLE "Expense" ENABLE ROW LEVEL SECURITY;

-- 5b. Receipts: photographed and itemized. Anyone can submit one (paid with their own money =
--     reimburse them); the owner approves, which books it as an Expense. Managers can put the
--     items into stock. Owner-entered receipts are approved straight away.
CREATE TABLE IF NOT EXISTS "Receipt" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "submittedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "purchaseDate" DATE NOT NULL,
  "vendor" TEXT,
  "total" NUMERIC(12,2) NOT NULL CHECK ("total" >= 0),
  "category" TEXT NOT NULL DEFAULT 'Supplies',
  "purpose" TEXT,
  "assignmentId" TEXT REFERENCES "Assignment"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "lines" JSONB NOT NULL DEFAULT '[]',
  "photoPath" TEXT,
  "fileName" TEXT,
  "reimburse" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK ("status" IN ('SUBMITTED', 'APPROVED', 'REJECTED', 'REIMBURSED')),
  "depotId" TEXT REFERENCES "SupplyDepot"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "stockedAt" TIMESTAMPTZ,
  "decidedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "decidedAt" TIMESTAMPTZ,
  "decisionNote" TEXT,
  "reimbursedAt" TIMESTAMPTZ,
  "expenseId" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "Receipt_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Receipt_status_idx" ON "Receipt"("status", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "Receipt_submitter_idx" ON "Receipt"("submittedById", "createdAt" DESC);
ALTER TABLE "Receipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Expense" ADD COLUMN IF NOT EXISTS "receiptId" TEXT REFERENCES "Receipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5c. Hiring paperwork per person (W-4, I-9, W-9, contractor agreement …). Owner only: these
--     hold Social Security numbers. Kept for the legal retention period: archived, never deleted.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "startDate" DATE;
CREATE TABLE IF NOT EXISTS "HiringDoc" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "docType" TEXT NOT NULL,
  "filePath" TEXT,
  "fileName" TEXT,
  "completedOn" DATE,
  "expiresOn" DATE,
  "note" TEXT,
  "uploadedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "archivedAt" TIMESTAMPTZ,
  CONSTRAINT "HiringDoc_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "HiringDoc_user_idx" ON "HiringDoc"("userId", "docType") WHERE "archivedAt" IS NULL;
ALTER TABLE "HiringDoc" ENABLE ROW LEVEL SECURITY;

-- 6. Internal notes on a team member. Owner only.
CREATE TABLE IF NOT EXISTS "TeamNote" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "authorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "TeamNote_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "TeamNote_user_idx" ON "TeamNote"("userId", "createdAt" DESC);
ALTER TABLE "TeamNote" ENABLE ROW LEVEL SECURITY;

-- 7. Performance reviews, with an optional attached file. Shared = the person can read it.
CREATE TABLE IF NOT EXISTS "PerformanceReview" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "reviewerId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "reviewDate" DATE NOT NULL,
  "periodStart" DATE,
  "periodEnd" DATE,
  "rating" INTEGER CHECK ("rating" IS NULL OR "rating" BETWEEN 1 AND 5),
  "strengths" TEXT,
  "improvements" TEXT,
  "goals" TEXT,
  "filePath" TEXT,
  "fileName" TEXT,
  "shared" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "PerformanceReview_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PerformanceReview_user_idx" ON "PerformanceReview"("userId", "reviewDate" DESC);
ALTER TABLE "PerformanceReview" ENABLE ROW LEVEL SECURITY;

-- 8. SOP steps ticked off, per person and Chicago day (a fresh list every day).
CREATE TABLE IF NOT EXISTS "SopCheck" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "sopId" TEXT NOT NULL REFERENCES "Sop"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "step" INTEGER NOT NULL CHECK ("step" >= 0),
  "day" DATE NOT NULL,
  "doneAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "SopCheck_pkey" PRIMARY KEY ("userId", "sopId", "version", "step", "day")
);
ALTER TABLE "SopCheck" ENABLE ROW LEVEL SECURITY;

-- 8b. Safety Data Sheets (OSHA HazCom: staff must be able to read them). One per product, usually
--     tied to an inventory item; found online automatically when an item is added, or attached by hand.
CREATE TABLE IF NOT EXISTS "SafetySheet" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "supplyId" TEXT REFERENCES "Supply"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "productName" TEXT NOT NULL,
  "manufacturer" TEXT,
  "url" TEXT,
  "filePath" TEXT,
  "fileName" TEXT,
  "source" TEXT NOT NULL DEFAULT 'MANUAL' CHECK ("source" IN ('AUTO', 'MANUAL')),
  "status" TEXT NOT NULL DEFAULT 'FOUND' CHECK ("status" IN ('FOUND', 'SEARCHING', 'NOT_FOUND')),
  "note" TEXT,
  "checkedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "archivedAt" TIMESTAMPTZ,
  CONSTRAINT "SafetySheet_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SafetySheet_supply_active" ON "SafetySheet"("supplyId") WHERE "archivedAt" IS NULL AND "supplyId" IS NOT NULL;
ALTER TABLE "SafetySheet" ENABLE ROW LEVEL SECURITY;

-- 8c. Client home notes staff should know before they go: smoking household, pets.
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "smoking" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "pets" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "petNotes" TEXT;

-- 9. Drop-off: record the check-in, put returned supplies back, end the day. Refuses while the
--    person is still checked in at a job.
CREATE OR REPLACE FUNCTION public.supply_dropoff(p_user TEXT, p_depot TEXT, p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION,
  p_acc DOUBLE PRECISION, p_distance DOUBLE PRECISION, p_within BOOLEAN, p_note TEXT, p_items JSONB,
  p_at TIMESTAMPTZ DEFAULT now())
RETURNS void LANGUAGE plpgsql SET search_path = public AS $fn$
DECLARE it JSONB;
BEGIN
  IF EXISTS (SELECT 1 FROM "TimeEntry" WHERE "userId" = p_user AND "clockOut" IS NULL AND "assignmentId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Check out of your job before dropping off.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO "Checkin" ("type", "userId", "depotId", "latitude", "longitude", "accuracyM", "distanceM", "withinFence", "note", "at")
  VALUES ('SUPPLY_DROPOFF', p_user, p_depot, p_lat, p_lng, p_acc, p_distance, p_within, p_note, p_at);
  FOR it IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) LOOP
    PERFORM public.adjust_stock(it->>'supplyId', p_depot, (it->>'qty')::int, 'RETURN', p_user, NULL);
  END LOOP;
  UPDATE "Break" SET "endedAt" = GREATEST("startedAt", p_at) WHERE "userId" = p_user AND "endedAt" IS NULL;
  UPDATE "Shift" SET "clockOut" = GREATEST("clockIn", p_at), "outLat" = p_lat, "outLng" = p_lng WHERE "userId" = p_user AND "clockOut" IS NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.supply_dropoff(TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, BOOLEAN, TEXT, JSONB, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.supply_dropoff(TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, BOOLEAN, TEXT, JSONB, TIMESTAMPTZ) TO service_role;

-- 10. Live updates for the new tables.
DO $$
DECLARE t text;
BEGIN
  IF to_regprocedure('public.notify_app_change()') IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['PayRate','Expense','TeamNote','PerformanceReview','SopCheck','SafetySheet','Receipt','HiringDoc']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS app_change ON public.%I', t);
    EXECUTE format('CREATE TRIGGER app_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.notify_app_change()', t);
  END LOOP;
END $$;
