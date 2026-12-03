-- Room notes: a cleaner's note on one room (section of the house) during a job, kept with the
-- room so whoever cleans it next sees it. Additive and idempotent.
CREATE TABLE IF NOT EXISTS "RoomNote" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "roomId" TEXT NOT NULL REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "assignmentId" TEXT REFERENCES "Assignment"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "userId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "body" TEXT NOT NULL CHECK (length("body") BETWEEN 1 AND 1000),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "RoomNote_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "RoomNote_room_idx" ON "RoomNote"("roomId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "RoomNote_job_idx" ON "RoomNote"("assignmentId");
ALTER TABLE "RoomNote" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF to_regprocedure('public.notify_app_change()') IS NULL THEN RETURN; END IF;
  DROP TRIGGER IF EXISTS app_change ON public."RoomNote";
  CREATE TRIGGER app_change AFTER INSERT OR UPDATE OR DELETE ON public."RoomNote" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_app_change();
END $$;
