-- Quote calculator: price a clean from the home's size, the kind of clean, how often and add-ons;
-- a branded quote the customer opens by a secret link (or as a PDF) and accepts or declines; the
-- home's size on the location, with laser-measured square footage. Additive and idempotent.

-- 1. Kind of clean: how much longer than a standard clean it takes (1 = standard, 1.5 = half again).
ALTER TABLE "ServiceType" ADD COLUMN IF NOT EXISTS "quoteMultiplier" NUMERIC(4,2) NOT NULL DEFAULT 1;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ServiceType_quoteMultiplier_check') THEN
    ALTER TABLE "ServiceType" ADD CONSTRAINT "ServiceType_quoteMultiplier_check" CHECK ("quoteMultiplier" > 0 AND "quoteMultiplier" <= 5);
  END IF;
END $$;
-- Sensible starting points for the default service names; the owner changes them in quote settings.
UPDATE "ServiceType" SET "quoteMultiplier" = 1.5 WHERE "quoteMultiplier" = 1 AND "name" ILIKE 'deep%';
UPDATE "ServiceType" SET "quoteMultiplier" = 0.85 WHERE "quoteMultiplier" = 1 AND "name" ILIKE 'maintenance%';

-- 2. The home's size on the location. sqftMeasuredAt is set when someone measured it with the laser.
ALTER TABLE "Location" ADD COLUMN IF NOT EXISTS "bedrooms" SMALLINT;
ALTER TABLE "Location" ADD COLUMN IF NOT EXISTS "fullBaths" SMALLINT;
ALTER TABLE "Location" ADD COLUMN IF NOT EXISTS "halfBaths" SMALLINT;
ALTER TABLE "Location" ADD COLUMN IF NOT EXISTS "sqft" INTEGER;
ALTER TABLE "Location" ADD COLUMN IF NOT EXISTS "sqftMeasuredAt" TIMESTAMPTZ;
ALTER TABLE "Location" ADD COLUMN IF NOT EXISTS "sqftMeasuredById" TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Location_sqftMeasuredById_fkey') THEN
    ALTER TABLE "Location" ADD CONSTRAINT "Location_sqftMeasuredById_fkey" FOREIGN KEY ("sqftMeasuredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 3. Add-ons (inside the oven, inside the fridge …): price and extra minutes. Retired, never deleted.
CREATE TABLE IF NOT EXISTS "QuoteAddon" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "name" TEXT NOT NULL CHECK (length("name") BETWEEN 1 AND 80),
  "price" NUMERIC(10,2) NOT NULL CHECK ("price" >= 0),
  "minutes" INTEGER NOT NULL DEFAULT 0 CHECK ("minutes" BETWEEN 0 AND 600),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "QuoteAddon_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "QuoteAddon" ENABLE ROW LEVEL SECURITY;
INSERT INTO "QuoteAddon" ("name", "price", "minutes", "sortOrder")
SELECT v.name, v.price, v.minutes, v.sort FROM (VALUES
  ('Inside the oven', 35, 30, 1), ('Inside the fridge', 35, 30, 2), ('Inside the cabinets', 40, 40, 3),
  ('Interior windows', 45, 45, 4), ('Baseboards', 30, 30, 5), ('Laundry (wash and fold one load)', 20, 15, 6)
) AS v(name, price, minutes, sort)
WHERE NOT EXISTS (SELECT 1 FROM "QuoteAddon");

-- 4. Quotes. For a client (clientId, usually a location) or someone not yet a client (prospect*).
-- inputs = what was typed, lines = the priced lines, both kept as they were when the quote was made.
CREATE SEQUENCE IF NOT EXISTS quote_number_seq START 1001;
GRANT USAGE ON SEQUENCE quote_number_seq TO service_role;
CREATE TABLE IF NOT EXISTS "Quote" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "number" TEXT NOT NULL DEFAULT ('Q-' || nextval('quote_number_seq')),
  "status" TEXT NOT NULL DEFAULT 'DRAFT' CHECK ("status" IN ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED')),
  "clientId" TEXT REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "locationId" TEXT REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "requestId" TEXT REFERENCES "ClientRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "prospectName" TEXT,
  "prospectEmail" TEXT,
  "prospectPhone" TEXT,
  "address" TEXT,
  "serviceTypeId" TEXT REFERENCES "ServiceType"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "frequency" TEXT NOT NULL DEFAULT 'once',
  "bedrooms" SMALLINT NOT NULL,
  "fullBaths" SMALLINT NOT NULL,
  "halfBaths" SMALLINT NOT NULL DEFAULT 0,
  "sqft" INTEGER NOT NULL,
  -- True when the square footage was measured on site with the laser (not an estimate).
  "sqftMeasured" BOOLEAN NOT NULL DEFAULT false,
  "inputs" JSONB NOT NULL DEFAULT '{}',
  "lines" JSONB NOT NULL DEFAULT '[]',
  "perVisit" NUMERIC(10,2) NOT NULL,
  "oneTime" NUMERIC(10,2) NOT NULL,
  "minutes" INTEGER NOT NULL,
  "note" TEXT,
  "validUntil" DATE,
  "token" TEXT NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  "createdById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "sentAt" TIMESTAMPTZ,
  "answeredAt" TIMESTAMPTZ,
  "answerNote" TEXT,
  CONSTRAINT "Quote_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Quote_who" CHECK ("clientId" IS NOT NULL OR "prospectName" IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS "Quote_number_key" ON "Quote"("number");
CREATE UNIQUE INDEX IF NOT EXISTS "Quote_token_key" ON "Quote"("token");
CREATE INDEX IF NOT EXISTS "Quote_client_idx" ON "Quote"("clientId");
CREATE INDEX IF NOT EXISTS "Quote_request_idx" ON "Quote"("requestId") WHERE "requestId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "Quote_location_idx" ON "Quote"("locationId") WHERE "locationId" IS NOT NULL;
ALTER TABLE "Quote" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t TEXT;
BEGIN
  IF to_regprocedure('public.notify_app_change()') IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['Quote','QuoteAddon']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS app_change ON public.%I', t);
    EXECUTE format('CREATE TRIGGER app_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.notify_app_change()', t);
  END LOOP;
END $$;

-- Where a quote came from: made by staff, or asked for on the public "Get a quote" page.
ALTER TABLE "Quote" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'STAFF';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Quote_source_check') THEN
    ALTER TABLE "Quote" ADD CONSTRAINT "Quote_source_check" CHECK ("source" IN ('STAFF', 'WEB'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "Quote_source_createdAt_idx" ON "Quote" ("source", "createdAt");
