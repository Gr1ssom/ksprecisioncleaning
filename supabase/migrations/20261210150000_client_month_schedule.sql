-- Monthly schedule review (v1.18.0): at the start of a month a client gets their visits for that
-- month on their portal (/c/<token>/schedule/<yyyy-mm>). They confirm it, leave a note, or pick a
-- new open date and time for a visit. Managers accept or decline each change.

-- 1. One row per client per month: sent when, and what the client said.
CREATE TABLE IF NOT EXISTS "ScheduleNotice" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "clientId" TEXT NOT NULL REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- First day of the month, e.g. 2027-01-01.
  "month" DATE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SENT' CHECK ("status" IN ('SENT', 'CONFIRMED', 'CHANGES', 'REVIEWED')),
  "sentAt" TIMESTAMPTZ,
  "sentTo" TEXT,
  "emailError" TEXT,
  "sentById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  -- The client's note, and when they last answered.
  "comment" TEXT,
  "respondedAt" TIMESTAMPTZ,
  "reviewedAt" TIMESTAMPTZ,
  "reviewedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "ScheduleNotice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ScheduleNotice_client_month_key" ON "ScheduleNotice"("clientId", "month");
CREATE INDEX IF NOT EXISTS "ScheduleNotice_month_idx" ON "ScheduleNotice"("month");
ALTER TABLE "ScheduleNotice" ENABLE ROW LEVEL SECURITY;

-- 2. A visit the client asked to move: from where it was to the open slot they picked.
--    Decided changes stay for the record; a newer answer withdraws the older pending one.
CREATE TABLE IF NOT EXISTS "ScheduleChange" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "noticeId" TEXT NOT NULL REFERENCES "ScheduleNotice"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "assignmentId" TEXT NOT NULL REFERENCES "Assignment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "fromDate" DATE NOT NULL,
  "fromTime" TEXT NOT NULL,
  "toDate" DATE NOT NULL,
  "toTime" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'ACCEPTED', 'DECLINED', 'WITHDRAWN')),
  "decidedAt" TIMESTAMPTZ,
  "decidedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "ScheduleChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ScheduleChange_notice_idx" ON "ScheduleChange"("noticeId");
-- At most one change waiting per visit.
CREATE UNIQUE INDEX IF NOT EXISTS "ScheduleChange_one_pending_key" ON "ScheduleChange"("assignmentId") WHERE "status" = 'PENDING';
ALTER TABLE "ScheduleChange" ENABLE ROW LEVEL SECURITY;

-- Live updates: managers' screens refresh when a client answers.
DO $$
DECLARE t TEXT;
BEGIN
  IF to_regprocedure('public.notify_app_change()') IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['ScheduleNotice','ScheduleChange']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS app_change ON public.%I', t);
    EXECUTE format('CREATE TRIGGER app_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.notify_app_change()', t);
  END LOOP;
END $$;
