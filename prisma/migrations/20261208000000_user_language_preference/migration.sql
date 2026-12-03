-- GramerBazaar: remember each account's language (Bengali default) for the website and emails.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "languagePreference" TEXT NOT NULL DEFAULT 'bn';
