-- The app's look is a per-person choice (classic black and white, or the dark Halloween theme), applied
-- to every page. It lived on the private My day board; it moves to the person so the app layout gets it
-- with the profile it already loads (no extra query).
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS look text NOT NULL DEFAULT 'classic';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'User_look_check') THEN
    ALTER TABLE "User" ADD CONSTRAINT "User_look_check" CHECK (look IN ('classic', 'halloween'));
  END IF;
END $$;

-- Keep the look anyone already picked on My day.
UPDATE "User" u SET look = 'halloween'
FROM "PersonalBoard" b
WHERE b."userId" = u.id AND b.data->>'theme' = 'halloween' AND u.look = 'classic';
