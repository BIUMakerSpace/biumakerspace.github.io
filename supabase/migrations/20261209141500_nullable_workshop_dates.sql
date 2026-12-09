-- Allow meetings to keep their registrations while their date is TBD.
ALTER TABLE public.workshop_meetings
  ALTER COLUMN starts_at DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.register_workshop_meeting(p_meeting_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_starts_at TIMESTAMPTZ;
  v_capacity INTEGER;
  v_cancelled BOOLEAN;
  v_published BOOLEAN;
  v_taken INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'יש להתחבר כדי להירשם';
  END IF;

  SELECT m.starts_at, m.capacity, m.is_cancelled, w.is_published
    INTO v_starts_at, v_capacity, v_cancelled, v_published
  FROM public.workshop_meetings m
  JOIN public.workshops w ON w.id = m.workshop_id
  WHERE m.id = p_meeting_id
  FOR UPDATE OF m;

  IF NOT FOUND OR NOT v_published THEN
    RAISE EXCEPTION 'המפגש לא נמצא';
  END IF;
  IF v_cancelled THEN
    RAISE EXCEPTION 'המפגש בוטל';
  END IF;
  IF v_starts_at IS NULL THEN
    RAISE EXCEPTION 'המועד טרם נקבע';
  END IF;
  IF v_starts_at <= now() THEN
    RAISE EXCEPTION 'המפגש כבר התחיל';
  END IF;
  IF EXISTS (SELECT 1 FROM public.workshop_registrations
             WHERE meeting_id = p_meeting_id AND user_id = v_uid) THEN
    RAISE EXCEPTION 'כבר נרשמת למפגש הזה';
  END IF;

  SELECT count(*) INTO v_taken FROM public.workshop_registrations WHERE meeting_id = p_meeting_id;
  IF v_taken >= v_capacity THEN
    RAISE EXCEPTION 'המפגש מלא';
  END IF;

  INSERT INTO public.workshop_registrations (meeting_id, user_id) VALUES (p_meeting_id, v_uid);
END;
$$;
