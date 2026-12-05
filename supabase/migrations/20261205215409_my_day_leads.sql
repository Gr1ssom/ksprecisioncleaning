-- My day (a personal dashboard per person), prospective clients (leads) and posts found online by
-- the daily lead scan. Additive and idempotent.

-- 1. Each person's own board: to-dos, meds, water, journal, goals, notes … as one JSON document.
-- Private to that person: only their own session reads or writes it (no manager, no owner).
-- No app_change trigger on purpose: it is never shown to anyone else, so other pages need no refresh.
CREATE TABLE IF NOT EXISTS "PersonalBoard" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "data" JSONB NOT NULL DEFAULT '{}',
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "PersonalBoard_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "PersonalBoard" ENABLE ROW LEVEL SECURITY;

-- 2. Prospective clients. Closed as WON or LOST, never deleted.
CREATE TABLE IF NOT EXISTS "Lead" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "name" TEXT NOT NULL CHECK (length("name") BETWEEN 1 AND 160),
  "contact" TEXT,
  "area" TEXT,
  "service" TEXT,
  "quote" NUMERIC(10,2),
  "followUp" DATE,
  "status" TEXT NOT NULL DEFAULT 'NEW' CHECK ("status" IN ('NEW', 'CONTACTED', 'WALKTHROUGH', 'QUOTED', 'WON', 'LOST')),
  "notes" TEXT,
  -- MANUAL = typed in; SCAN = saved from a post found online; WEB_QUOTE = the public quote page.
  "source" TEXT NOT NULL DEFAULT 'MANUAL' CHECK ("source" IN ('MANUAL', 'SCAN', 'WEB_QUOTE')),
  "url" TEXT,
  "quoteId" TEXT REFERENCES "Quote"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "clientId" TEXT REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "closedAt" TIMESTAMPTZ,
  CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Lead_status_idx" ON "Lead"("status", "followUp");
CREATE UNIQUE INDEX IF NOT EXISTS "Lead_quote_key" ON "Lead"("quoteId") WHERE "quoteId" IS NOT NULL;
ALTER TABLE "Lead" ENABLE ROW LEVEL SECURITY;

-- 3. Public posts the daily scan found (people asking for a cleaner). One row per link.
CREATE TABLE IF NOT EXISTS "LeadFind" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "url" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "snippet" TEXT,
  "site" TEXT,
  "kind" TEXT NOT NULL DEFAULT 'RESIDENTIAL' CHECK ("kind" IN ('RESIDENTIAL', 'COMMERCIAL')),
  "posted" TEXT,
  "area" TEXT,
  "status" TEXT NOT NULL DEFAULT 'NEW' CHECK ("status" IN ('NEW', 'SAVED', 'DISMISSED')),
  "leadId" TEXT REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "foundAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "decidedAt" TIMESTAMPTZ,
  CONSTRAINT "LeadFind_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "LeadFind_url_key" ON "LeadFind"("url");
CREATE INDEX IF NOT EXISTS "LeadFind_status_idx" ON "LeadFind"("status", "foundAt");
ALTER TABLE "LeadFind" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t TEXT;
BEGIN
  IF to_regprocedure('public.notify_app_change()') IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['Lead','LeadFind']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS app_change ON public.%I', t);
    EXECUTE format('CREATE TRIGGER app_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.notify_app_change()', t);
  END LOOP;
END $$;
