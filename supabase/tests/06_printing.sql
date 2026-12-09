-- 3D printing is only for users with the "printer" role (and admins).
BEGIN;
\ir 00_helpers.sql.inc
SELECT plan(14);

SELECT pg_temp.make_user('alice@x.com', 'Alice') AS alice \gset
SELECT pg_temp.make_user('pat@x.com', 'Pat') AS pat \gset
SELECT pg_temp.make_user('admin@x.com', 'Admin', true) AS admin \gset
INSERT INTO public.user_roles (user_id, role) VALUES (:'pat', 'printer');

SELECT ok(NOT public.can_print(:'alice'), 'a regular user cannot print');
SELECT ok(public.can_print(:'pat'), 'a user with the printer role can print');
SELECT ok(public.can_print(:'admin'), 'admins can always print');

-- Print requests
SELECT pg_temp.as_user(:'alice');
SELECT throws_ok(
  format($$ INSERT INTO public.print_requests
              (user_id, requester_name, requester_email, requester_phone, purpose, filament_color, stl_file_path, stl_file_name)
            VALUES (%L, 'A', 'a@x.com', '050', 'a part', 'שחור', %L, 'a.stl') $$, :'alice', :'alice' || '/a.stl'),
  '42501', NULL, 'a regular user cannot send a print request');
SELECT throws_ok(
  format($$ INSERT INTO storage.objects (bucket_id, name) VALUES ('stl-files', %L) $$, :'alice' || '/a.stl'),
  '42501', NULL, 'a regular user cannot upload an STL file');
SELECT throws_ok(
  format($$ INSERT INTO public.user_roles (user_id, role) VALUES (%L, 'printer') $$, :'alice'),
  '42501', NULL, 'users cannot give themselves the printer role');

SELECT pg_temp.as_user(:'pat');
SELECT lives_ok(
  format($$ INSERT INTO storage.objects (bucket_id, name) VALUES ('stl-files', %L) $$, :'pat' || '/p.stl'),
  'a printer can upload an STL file to their own folder');
SELECT throws_ok(
  format($$ INSERT INTO storage.objects (bucket_id, name) VALUES ('stl-files', %L) $$, :'alice' || '/p.stl'),
  '42501', NULL, 'but not into someone else''s folder');
SELECT lives_ok(
  format($$ INSERT INTO public.print_requests
              (user_id, requester_name, requester_email, requester_phone, purpose, filament_color, stl_file_path, stl_file_name, status, admin_notes)
            VALUES (%L, 'P', 'p@x.com', '050', 'a part', 'שחור', %L, 'p.stl', 'approved', 'free!') $$, :'pat', :'pat' || '/p.stl'),
  'a printer can send a print request');
SELECT results_eq(
  $$ SELECT status, admin_notes FROM public.print_requests $$,
  $$ VALUES ('pending'::TEXT, NULL::TEXT) $$,
  'a user-inserted print request is forced to pending with no admin notes');

-- Admins grant and take away the role from the site.
SELECT pg_temp.as_user(:'admin');
SELECT lives_ok(
  format($$ INSERT INTO public.user_roles (user_id, role) VALUES (%L, 'printer') $$, :'alice'),
  'an admin can give a user the printer role');
SELECT lives_ok(
  format($$ DELETE FROM public.user_roles WHERE user_id = %L AND role = 'printer' $$, :'pat'),
  'an admin can take the printer role away');

-- Without the role, Pat still sees and can cancel the pending request.
SELECT pg_temp.as_user(:'pat');
SELECT lives_ok(
  $$ UPDATE public.print_requests SET status = 'cancelled' $$,
  'a user who lost the role can still cancel their pending request');
SELECT results_eq(
  $$ SELECT status FROM public.print_requests $$,
  $$ VALUES ('cancelled'::TEXT) $$,
  'and sees it as cancelled');

SELECT * FROM finish();
ROLLBACK;
