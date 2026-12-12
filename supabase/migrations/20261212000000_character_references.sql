-- Per-character reference photos and a multi-angle identity sheet.
--
-- reference_photo_paths: storage paths in the "photos" bucket of the real photos
-- that show this character, in priority order. They can be project photos or
-- photos uploaded for this character alone ("<user>/<project>/characters/<id>/...").
-- NULL means nobody has chosen yet, so the portrait route auto-selects from the
-- project's photos and saves its pick; an empty array means "no photos" on purpose.
--
-- turnaround_path: storage path in the "portraits" bucket of a painted three-view
-- sheet (front, three-quarter, smiling) used as the identity anchor when
-- illustrating pages and covers. Internal only; never shown to the user.

alter table public.characters
  add column if not exists reference_photo_paths text[],
  add column if not exists turnaround_path text;
