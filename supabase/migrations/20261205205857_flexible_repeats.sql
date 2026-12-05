-- Flexible repeating jobs: daily, several weekdays a week (e.g. every weekday, Mon/Wed/Fri), every
-- N months, a day of the month, a visit limit and pauses. Additive and idempotent: existing series
-- keep working unchanged (their new columns take the defaults).
ALTER TABLE "JobSeries" ADD COLUMN IF NOT EXISTS "everyDays" SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE "JobSeries" ADD COLUMN IF NOT EXISTS "everyMonths" SMALLINT NOT NULL DEFAULT 1;
-- Weekly: the weekdays it lands on (0 = Sunday … 6 = Saturday). NULL = the start date's weekday.
ALTER TABLE "JobSeries" ADD COLUMN IF NOT EXISTS "daysOfWeek" SMALLINT[];
-- 'monthday': the day of the month (31 = the last day; shorter months use their last day).
ALTER TABLE "JobSeries" ADD COLUMN IF NOT EXISTS "monthDay" SMALLINT;
-- Stop after this many visits (pauses don't count). NULL = no limit.
ALTER TABLE "JobSeries" ADD COLUMN IF NOT EXISTS "maxVisits" SMALLINT;
-- Date ranges with no visits: [{"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"}].
ALTER TABLE "JobSeries" ADD COLUMN IF NOT EXISTS "pauses" JSONB NOT NULL DEFAULT '[]';

DO $$
BEGIN
  ALTER TABLE "JobSeries" DROP CONSTRAINT IF EXISTS "JobSeries_pattern_check";
  ALTER TABLE "JobSeries" ADD CONSTRAINT "JobSeries_pattern_check" CHECK ("pattern" IN ('daily', 'weekly', 'monthly', 'monthday'));
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'JobSeries_everyDays_check') THEN
    ALTER TABLE "JobSeries" ADD CONSTRAINT "JobSeries_everyDays_check" CHECK ("everyDays" BETWEEN 1 AND 30);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'JobSeries_everyMonths_check') THEN
    ALTER TABLE "JobSeries" ADD CONSTRAINT "JobSeries_everyMonths_check" CHECK ("everyMonths" BETWEEN 1 AND 12);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'JobSeries_monthDay_check') THEN
    ALTER TABLE "JobSeries" ADD CONSTRAINT "JobSeries_monthDay_check" CHECK ("monthDay" IS NULL OR "monthDay" BETWEEN 1 AND 31);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'JobSeries_maxVisits_check') THEN
    ALTER TABLE "JobSeries" ADD CONSTRAINT "JobSeries_maxVisits_check" CHECK ("maxVisits" IS NULL OR "maxVisits" BETWEEN 1 AND 500);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'JobSeries_daysOfWeek_check') THEN
    ALTER TABLE "JobSeries" ADD CONSTRAINT "JobSeries_daysOfWeek_check" CHECK ("daysOfWeek" IS NULL OR "daysOfWeek" <@ ARRAY[0,1,2,3,4,5,6]::SMALLINT[]);
  END IF;
END $$;
