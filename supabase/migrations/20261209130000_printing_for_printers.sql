-- 3D printing is back, but only for people an admin has approved: users with the new "printer"
-- role (admins can always print). Everyone keeps seeing and cancelling their own past requests.
--
-- 20261208150000 removed printing; it may or may not have been applied to a given database, so
-- this recreates whatever is missing and replaces the access rules either way. Safe to run twice,
-- including pasted into the dashboard's SQL Editor.

ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'printer';

-- Compares the role as text: a new enum value can't be used in the transaction that adds it.
CREATE OR REPLACE FUNCTION public.can_print(_user_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role::TEXT IN ('printer', 'admin')
  )
$$;
COMMENT ON FUNCTION public.can_print(UUID) IS
  'True for users with the printer or admin role. SECURITY DEFINER so RLS policies can call it.';
REVOKE ALL ON FUNCTION public.can_print(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_print(UUID) TO authenticated, service_role;

-- ============================================================================
-- Tables (as in the baseline + hardening migrations)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.print_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requester_name TEXT NOT NULL,
  requester_email TEXT NOT NULL,
  requester_phone TEXT NOT NULL,
  purpose TEXT NOT NULL,
  filament_color TEXT NOT NULL,
  stl_file_path TEXT NOT NULL,
  stl_file_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  admin_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT print_requests_status_check
    CHECK (status IN ('pending', 'approved', 'printing', 'ready', 'completed', 'rejected', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS public.filament_colors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  hex TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_print_updated ON public.print_requests;
CREATE TRIGGER trg_print_updated BEFORE UPDATE ON public.print_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS guard_request_write ON public.print_requests;
CREATE TRIGGER guard_request_write BEFORE INSERT OR UPDATE ON public.print_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_request_write();
DROP TRIGGER IF EXISTS set_filament_colors_updated_at ON public.filament_colors;
CREATE TRIGGER set_filament_colors_updated_at BEFORE UPDATE ON public.filament_colors
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.print_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.filament_colors ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- Access rules
-- ============================================================================

DROP POLICY IF EXISTS "Users view own print requests" ON public.print_requests;
DROP POLICY IF EXISTS "Admins view all print requests" ON public.print_requests;
DROP POLICY IF EXISTS "Users create own print requests" ON public.print_requests;
DROP POLICY IF EXISTS "Printers create own print requests" ON public.print_requests;
DROP POLICY IF EXISTS "Admins update print requests" ON public.print_requests;
DROP POLICY IF EXISTS "Users cancel own pending print requests" ON public.print_requests;

CREATE POLICY "Users view own print requests" ON public.print_requests
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Admins view all print requests" ON public.print_requests
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Printers create own print requests" ON public.print_requests
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id AND public.can_print(auth.uid()));
CREATE POLICY "Admins update print requests" ON public.print_requests
  FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin'));
-- Cancelling stays possible after the role is taken away.
CREATE POLICY "Users cancel own pending print requests" ON public.print_requests
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND status = 'pending')
  WITH CHECK (auth.uid() = user_id AND status = 'cancelled');

DROP POLICY IF EXISTS "Anyone can view active colors" ON public.filament_colors;
DROP POLICY IF EXISTS "Admins manage colors" ON public.filament_colors;
CREATE POLICY "Anyone can view active colors" ON public.filament_colors
  FOR SELECT USING (is_active = true OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins manage colors" ON public.filament_colors
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- Same privileges as every other table (explicit_api_grants + the revokes after it).
REVOKE ALL ON public.print_requests, public.filament_colors FROM anon, authenticated;
GRANT SELECT ON public.filament_colors TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.print_requests, public.filament_colors TO authenticated;
GRANT ALL ON public.print_requests, public.filament_colors TO service_role;

-- STL files: private. Only printers upload; everyone keeps access to their own folder.
DROP POLICY IF EXISTS "Users upload own STL" ON storage.objects;
DROP POLICY IF EXISTS "Printers upload own STL" ON storage.objects;
DROP POLICY IF EXISTS "Users read own STL" ON storage.objects;
DROP POLICY IF EXISTS "Admins read all STL" ON storage.objects;
DROP POLICY IF EXISTS "Users delete own STL" ON storage.objects;

CREATE POLICY "Printers upload own STL" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'stl-files' AND (storage.foldername(name))[1] = auth.uid()::text
    AND public.can_print(auth.uid())
  );
CREATE POLICY "Users read own STL" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'stl-files' AND (storage.foldername(name))[1] = auth.uid()::text
  );
CREATE POLICY "Admins read all STL" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'stl-files' AND public.has_role(auth.uid(), 'admin')
  );
CREATE POLICY "Users delete own STL" ON storage.objects
  FOR DELETE TO authenticated USING (
    bucket_id = 'stl-files' AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- ============================================================================
-- Reference data removed with printing
-- ============================================================================

INSERT INTO public.filament_colors (name, hex, sort_order)
SELECT * FROM (VALUES
  ('שחור', '#1a1a1a', 1), ('לבן', '#f5f5f5', 2), ('אפור', '#888888', 3), ('כחול', '#2563eb', 4),
  ('אדום', '#dc2626', 5), ('ירוק', '#16a34a', 6), ('צהוב', '#eab308', 7), ('כתום', '#ea580c', 8)
) AS v(name, hex, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM public.filament_colors);

INSERT INTO public.email_templates (key, label, subject, body) VALUES
  ('print_approved', 'הדפסה – אושר', 'בקשת ההדפסה שלך אושרה', 'שלום {first_name},

בקשת ההדפסה שלך אושרה ונכנסה לתור. נעדכן אותך כשהיא מוכנה.

מייקרספייס'),
  ('print_rejected', 'הדפסה – נדחה', 'בקשת ההדפסה שלך נדחתה', 'שלום {first_name},

לצערנו בקשת ההדפסה שלך נדחתה. נשמח לעזור לך להבין מדוע ולמצוא פתרון.

מייקרספייס'),
  ('print_printing', 'הדפסה – בהדפסה', 'ההדפסה שלך בעבודה', 'שלום {first_name},

התחלנו להדפיס את הקובץ שלך. נעדכן אותך כשיהיה מוכן לאיסוף.

מייקרספייס'),
  ('print_ready', 'הדפסה – מוכן לאיסוף', 'ההדפסה שלך מוכנה לאיסוף', 'שלום {first_name},

ההדפסה שלך מוכנה לאיסוף במייקרספייס.

מייקרספייס'),
  ('print_completed', 'הדפסה – הושלם', 'תודה!', 'שלום {first_name},

תודה שאספת את ההדפסה. מקווים שאהבת!

מייקרספייס')
ON CONFLICT (key) DO NOTHING;
