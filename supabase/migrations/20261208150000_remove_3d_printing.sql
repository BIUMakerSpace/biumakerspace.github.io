-- 3D printing requests are retired: remove their tables, email templates and file access.
--
-- Dropping print_requests also drops its triggers, policies and status CHECK. The private
-- "stl-files" bucket stays (Supabase doesn't allow deleting buckets from SQL), but with its
-- policies gone nobody can upload to it or read from it any more; delete it in the dashboard
-- (Storage) once its old files aren't needed.
--
-- Written to be safe to run twice, so it can also be pasted into the dashboard's SQL Editor.

DROP TABLE IF EXISTS public.print_requests;
DROP TABLE IF EXISTS public.filament_colors;

DELETE FROM public.email_templates WHERE key LIKE 'print\_%';

DROP POLICY IF EXISTS "Users upload own STL" ON storage.objects;
DROP POLICY IF EXISTS "Users read own STL" ON storage.objects;
DROP POLICY IF EXISTS "Admins read all STL" ON storage.objects;
DROP POLICY IF EXISTS "Users delete own STL" ON storage.objects;
