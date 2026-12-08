-- Add eBook unlock, pricing credit, contact email, and regeneration cap fields to projects
ALTER TABLE projects
ADD COLUMN IF NOT EXISTS ebook_unlocked boolean NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS ebook_paid_cents integer NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS ebook_stripe_payment_intent_id text,
ADD COLUMN IF NOT EXISTS ebook_stripe_session_id text,
ADD COLUMN IF NOT EXISTS contact_email text,
ADD COLUMN IF NOT EXISTS regeneration_count integer NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS regeneration_limit integer NOT NULL DEFAULT 15;

-- Preserve access for any projects that have already started or finished generating
UPDATE projects
SET
    ebook_unlocked = true
WHERE
    status <> 'draft';