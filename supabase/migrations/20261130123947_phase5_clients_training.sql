-- Phase 5: clients ask for work and accept quotes from their portal; onboarding, training
-- sign-offs and SOP quizzes; indexes for the slower pages. Additive and idempotent.

-- 1. Client requests and quotes. A request comes from the portal link (no sign-in; the portal
--    token is the key). A manager books it or answers with a quote, which the client accepts or
--    declines on the portal. Accepting books the job (or series).
CREATE TABLE IF NOT EXISTS "ClientRequest" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "clientId" TEXT NOT NULL REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "locationId" TEXT REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "kind" TEXT NOT NULL DEFAULT 'VISIT' CHECK ("kind" IN ('VISIT', 'QUOTE')),
  "serviceTypeId" TEXT REFERENCES "ServiceType"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "preferredDate" DATE,
  "preferredTime" TEXT,
  "repeat" TEXT NOT NULL DEFAULT 'once',
  "details" TEXT,
  "contactName" TEXT,
  "contactPhone" TEXT,
  "status" TEXT NOT NULL DEFAULT 'NEW' CHECK ("status" IN ('NEW', 'QUOTED', 'BOOKED', 'DECLINED', 'CLOSED')),
  -- The quote: price per visit, what's included, and the date/time it books for.
  "quotePrice" NUMERIC(10,2),
  "quoteNote" TEXT,
  "quoteDate" DATE,
  "quoteTime" TEXT,
  "quotedAt" TIMESTAMPTZ,
  "quotedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "answeredAt" TIMESTAMPTZ,
  "closedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "closeNote" TEXT,
  "assignmentId" TEXT REFERENCES "Assignment"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "seriesId" TEXT REFERENCES "JobSeries"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "ClientRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ClientRequest_client_idx" ON "ClientRequest"("clientId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ClientRequest_open_idx" ON "ClientRequest"("status") WHERE "status" IN ('NEW', 'QUOTED');
ALTER TABLE "ClientRequest" ENABLE ROW LEVEL SECURITY;

-- 2. Onboarding: the owner's checklist for every new hire, and who has done which step.
CREATE TABLE IF NOT EXISTS "OnboardingStep" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "title" TEXT NOT NULL,
  "detail" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "OnboardingStep_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "OnboardingStep" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "OnboardingDone" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "stepId" TEXT NOT NULL REFERENCES "OnboardingStep"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "doneAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "doneById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "OnboardingDone_pkey" PRIMARY KEY ("userId", "stepId")
);
ALTER TABLE "OnboardingDone" ENABLE ROW LEVEL SECURITY;

-- 3. Training sign-offs: a trainer or manager confirms someone can work a location (or follow an
--    SOP) on their own. Revoked sign-offs stay for the record.
CREATE TABLE IF NOT EXISTS "TrainingSignoff" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "locationId" TEXT REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "sopId" TEXT REFERENCES "Sop"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "signedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "signedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "note" TEXT,
  "revokedAt" TIMESTAMPTZ,
  "revokedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "TrainingSignoff_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TrainingSignoff_one_target" CHECK (("locationId" IS NULL) <> ("sopId" IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "TrainingSignoff_location_active" ON "TrainingSignoff"("userId", "locationId") WHERE "revokedAt" IS NULL AND "locationId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "TrainingSignoff_sop_active" ON "TrainingSignoff"("userId", "sopId") WHERE "revokedAt" IS NULL AND "sopId" IS NOT NULL;
ALTER TABLE "TrainingSignoff" ENABLE ROW LEVEL SECURITY;

-- 4. SOP quizzes: questions live on the SOP ([{q, options: [..], answer: index}]); attempts are kept.
ALTER TABLE "Sop" ADD COLUMN IF NOT EXISTS "quiz" JSONB NOT NULL DEFAULT '[]';
CREATE TABLE IF NOT EXISTS "QuizAttempt" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "sopId" TEXT NOT NULL REFERENCES "Sop"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "score" INTEGER NOT NULL,
  "total" INTEGER NOT NULL,
  "passed" BOOLEAN NOT NULL,
  "at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "QuizAttempt_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "QuizAttempt_user_idx" ON "QuizAttempt"("userId", "sopId", "at" DESC);
ALTER TABLE "QuizAttempt" ENABLE ROW LEVEL SECURITY;

-- 5. Indexes for the slower pages (trends, reports, schedule estimates).
CREATE INDEX IF NOT EXISTS "Assignment_status_date_idx" ON "Assignment"("status", "date");
CREATE INDEX IF NOT EXISTS "Assignment_location_date_idx" ON "Assignment"("locationId", "date");
CREATE INDEX IF NOT EXISTS "Checkin_assignment_type_idx" ON "Checkin"("assignmentId", "type");
CREATE INDEX IF NOT EXISTS "Invoice_status_issue_idx" ON "Invoice"("status", "issueDate");
CREATE INDEX IF NOT EXISTS "StockMovement_reason_at_idx" ON "StockMovement"("reason", "at");

-- 6. Live updates for the new tables.
DO $$
DECLARE t text;
BEGIN
  IF to_regprocedure('public.notify_app_change()') IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['ClientRequest','OnboardingStep','OnboardingDone','TrainingSignoff','QuizAttempt']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS app_change ON public.%I', t);
    EXECUTE format('CREATE TRIGGER app_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.notify_app_change()', t);
  END LOOP;
END $$;
