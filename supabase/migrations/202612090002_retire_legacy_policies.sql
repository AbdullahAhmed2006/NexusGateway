-- Restrict the previous prototype's profiles and public avatar storage in hosted projects.
DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
REVOKE ALL ON public.profiles FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS avatars_public_select ON storage.objects;
DROP POLICY IF EXISTS avatars_owner_insert ON storage.objects;
DROP POLICY IF EXISTS avatars_owner_update ON storage.objects;
DROP POLICY IF EXISTS avatars_owner_delete ON storage.objects;
UPDATE storage.buckets SET public = false WHERE id = 'avatars';
