-- Security, RLS hardening, status constraint fix, and atomic AI quota helpers.

-- ── 1. Allow 'failed' in projects_status_check ────────────────────────────────
-- Previously missing, causing worker failure updates to be silently rejected
-- and leaving projects stuck in 'generating' forever.
ALTER TABLE public.projects
  DROP CONSTRAINT IF EXISTS projects_status_check;

ALTER TABLE public.projects
  ADD CONSTRAINT projects_status_check
  CHECK (
    status = ANY (ARRAY[
      'draft'::text,
      'generating'::text,
      'ready'::text,
      'failed'::text,
      'ordered'::text,
      'printing'::text,
      'shipped'::text
    ])
  );

-- ── 2. Track per-project portrait & full-book generation counts ───────────────
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS portrait_generation_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS full_generation_count integer NOT NULL DEFAULT 0;

-- ── 3. Protect server-owned billing, status, and quota columns on projects ────
-- Clients using the anon/authenticated JWT can still create draft projects and
-- edit title/description/conversation, but cannot self-unlock, forge eBook
-- credits, raise regeneration limits, or change generation/order status.
CREATE OR REPLACE FUNCTION public.protect_project_server_fields()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO 'public'
AS $$
BEGIN
  IF auth.role() IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.ebook_unlocked IS DISTINCT FROM false
         OR NEW.ebook_paid_cents IS DISTINCT FROM 0
         OR NEW.ebook_stripe_payment_intent_id IS NOT NULL
         OR NEW.ebook_stripe_session_id IS NOT NULL
         OR NEW.regeneration_count IS DISTINCT FROM 0
         OR NEW.regeneration_limit IS DISTINCT FROM 15
         OR NEW.portrait_generation_count IS DISTINCT FROM 0
         OR NEW.full_generation_count IS DISTINCT FROM 0
         OR NEW.status IS DISTINCT FROM 'draft'
      THEN
        RAISE EXCEPTION 'Protected project fields can only be set by the server'
          USING ERRCODE = '42501';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.user_id IS DISTINCT FROM OLD.user_id
         OR NEW.status IS DISTINCT FROM OLD.status
         OR NEW.ebook_unlocked IS DISTINCT FROM OLD.ebook_unlocked
         OR NEW.ebook_paid_cents IS DISTINCT FROM OLD.ebook_paid_cents
         OR NEW.ebook_stripe_payment_intent_id IS DISTINCT FROM OLD.ebook_stripe_payment_intent_id
         OR NEW.ebook_stripe_session_id IS DISTINCT FROM OLD.ebook_stripe_session_id
         OR NEW.regeneration_count IS DISTINCT FROM OLD.regeneration_count
         OR NEW.regeneration_limit IS DISTINCT FROM OLD.regeneration_limit
         OR NEW.portrait_generation_count IS DISTINCT FROM OLD.portrait_generation_count
         OR NEW.full_generation_count IS DISTINCT FROM OLD.full_generation_count
      THEN
        RAISE EXCEPTION 'Protected project fields can only be modified by the server'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_project_server_fields_trigger ON public.projects;
CREATE TRIGGER protect_project_server_fields_trigger
  BEFORE INSERT OR UPDATE ON public.projects
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_project_server_fields();

-- ── 4. Lock down orders table to read-only for clients ────────────────────────
-- Orders are created and mutated exclusively by server routes, webhooks, and
-- background workers using the service role.
DROP POLICY IF EXISTS "Users can manage own orders" ON public.orders;
DROP POLICY IF EXISTS "Users can view own orders" ON public.orders;

CREATE POLICY "Users can view own orders"
  ON public.orders
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- ── 5. Scope storybooks storage SELECT & INSERT policies to project owners ────
-- Previously any authenticated user could read or upload objects anywhere in
-- the storybooks bucket.
DROP POLICY IF EXISTS "Users can read storybooks" ON storage.objects;
DROP POLICY IF EXISTS "Users can read storybooks for own projects" ON storage.objects;
CREATE POLICY "Users can read storybooks for own projects"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'storybooks'
    AND EXISTS (
      SELECT 1 FROM public.projects p
      WHERE p.id::text = (storage.foldername(name))[1]
        AND p.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Users can upload storybooks" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload storybooks for own projects" ON storage.objects;
CREATE POLICY "Users can upload storybooks for own projects"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'storybooks'
    AND EXISTS (
      SELECT 1 FROM public.projects p
      WHERE p.id::text = (storage.foldername(name))[1]
        AND p.user_id = auth.uid()
    )
  );

-- ── 6. Atomic AI quota RPCs (service_role only) ───────────────────────────────
CREATE OR REPLACE FUNCTION public.consume_regeneration(
  p_project_id uuid,
  p_cost integer DEFAULT 1
)
  RETURNS TABLE(regeneration_count integer, regeneration_limit integer)
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.projects p
     SET regeneration_count = p.regeneration_count + p_cost
   WHERE p.id = p_project_id
     AND p.ebook_unlocked = true
     AND p.regeneration_count + p_cost <= p.regeneration_limit
  RETURNING p.regeneration_count, p.regeneration_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.refund_regeneration(
  p_project_id uuid,
  p_cost integer DEFAULT 1
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $$
BEGIN
  UPDATE public.projects
     SET regeneration_count = GREATEST(0, regeneration_count - p_cost)
   WHERE id = p_project_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_portrait_generation(
  p_project_id uuid,
  p_limit integer DEFAULT 20
)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.projects
     SET portrait_generation_count = portrait_generation_count + 1
   WHERE id = p_project_id
     AND portrait_generation_count < p_limit
  RETURNING portrait_generation_count INTO v_count;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_full_generation(
  p_project_id uuid,
  p_max_runs integer DEFAULT 3
)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.projects
     SET status = 'generating',
         full_generation_count = full_generation_count + 1
   WHERE id = p_project_id
     AND ebook_unlocked = true
     AND status <> 'generating'
     AND full_generation_count < p_max_runs
  RETURNING full_generation_count INTO v_count;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_regeneration(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_regeneration(uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.refund_regeneration(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_regeneration(uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.consume_portrait_generation(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_portrait_generation(uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.claim_full_generation(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_full_generation(uuid, integer) TO service_role;
