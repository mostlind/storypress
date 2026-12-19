-- Ensure the remaining storage buckets exist on fresh Supabase projects.
-- (`portraits` is already created in 20260911040000_characters_portraits_storage.sql.)
-- Note: `photos` is public because /api/upload stores and returns getPublicUrl() URLs;
-- `portraits` and `storybooks` are private and served via signed URLs.

insert into storage.buckets (id, name, public)
values
  ('photos', 'photos', true),
  ('storybooks', 'storybooks', false)
on conflict (id) do nothing;
