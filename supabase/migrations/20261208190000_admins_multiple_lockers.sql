-- Admins may hold more than one locker (e.g. for makerspace equipment); everyone else keeps one.
-- Same as the baseline claim_locker() except the one-per-user check skips admins.

CREATE OR REPLACE FUNCTION public.claim_locker(p_number INTEGER, p_pin TEXT)
RETURNS public.lockers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_name TEXT;
  v_email TEXT;
  v_row public.lockers;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_pin IS NULL OR length(btrim(p_pin)) < 3 THEN
    RAISE EXCEPTION 'PIN too short';
  END IF;
  IF NOT public.has_role(v_user, 'admin')
     AND EXISTS (SELECT 1 FROM public.lockers WHERE occupied_by = v_user) THEN
    RAISE EXCEPTION 'You already have a locker assigned';
  END IF;

  SELECT full_name, email INTO v_name, v_email
  FROM public.profiles WHERE id = v_user;

  UPDATE public.lockers
  SET occupied_by = v_user,
      occupant_name = COALESCE(v_name, v_email),
      occupant_email = v_email,
      pin_code = btrim(p_pin),
      occupied_at = now()
  WHERE number = p_number AND occupied_by IS NULL
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'Locker not available';
  END IF;

  RETURN v_row;
END;
$$;

-- get_my_locker() already returns every locker the caller holds; keep it ordered.
CREATE OR REPLACE FUNCTION public.get_my_locker()
RETURNS SETOF public.lockers
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT * FROM public.lockers WHERE occupied_by = auth.uid() ORDER BY number;
END;
$$;
