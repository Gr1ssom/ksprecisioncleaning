-- Trainer access level, per-person scope, task/SOP acknowledgements on the job, invoice paid date.
-- Additive and idempotent.

-- 1. Trainer sits between staff and manager.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'TRAINER' BEFORE 'MANAGER';

-- 2. Scope: the clients and/or locations a person is limited to. No rows = no limit.
--    Managers and trainers see only what is in scope; staff can only be given, or claim, jobs in scope.
CREATE TABLE IF NOT EXISTS "UserScope" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "clientId" TEXT REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "locationId" TEXT REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "UserScope_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "UserScope_one_target" CHECK (("clientId" IS NULL) <> ("locationId" IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "UserScope_user_client_key" ON "UserScope"("userId", "clientId") WHERE "clientId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "UserScope_user_location_key" ON "UserScope"("userId", "locationId") WHERE "locationId" IS NOT NULL;
ALTER TABLE "UserScope" ENABLE ROW LEVEL SECURITY;

-- 3. Acknowledgements.
--    TaskAck: this person has seen this task for this room (asked again only for tasks added later).
CREATE TABLE IF NOT EXISTS "TaskAck" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "roomId" TEXT NOT NULL REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "label" TEXT NOT NULL,
  "assignmentId" TEXT REFERENCES "Assignment"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "ackedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "TaskAck_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TaskAck_user_room_label_key" UNIQUE ("userId", "roomId", "label")
);
CREATE INDEX IF NOT EXISTS "TaskAck_room_idx" ON "TaskAck"("roomId");
ALTER TABLE "TaskAck" ENABLE ROW LEVEL SECURITY;

--    JobBriefing: at the start of a job, this person acknowledged what was new (SOPs and tasks).
CREATE TABLE IF NOT EXISTS "JobBriefing" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "assignmentId" TEXT NOT NULL REFERENCES "Assignment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "sopCount" INTEGER NOT NULL DEFAULT 0,
  "taskCount" INTEGER NOT NULL DEFAULT 0,
  "ackedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "JobBriefing_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "JobBriefing_assignment_user_key" UNIQUE ("assignmentId", "userId")
);
ALTER TABLE "JobBriefing" ENABLE ROW LEVEL SECURITY;

-- 4. When an invoice was paid, so "paid this month" counts the month the money came in.
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMPTZ;
UPDATE "Invoice" SET "paidAt" = COALESCE("sentAt", "createdAt") WHERE "status" = 'PAID' AND "paidAt" IS NULL;

-- 5. Live updates for the new tables (see notify_app_change).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['UserScope','TaskAck','JobBriefing'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS app_change ON public.%I', t);
    EXECUTE format('CREATE TRIGGER app_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.notify_app_change()', t);
  END LOOP;
END $$;
