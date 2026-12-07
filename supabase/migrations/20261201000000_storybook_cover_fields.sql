-- Add back cover, cover art briefs, back blurb, and spine color to storybooks.

alter table public.storybooks
  add column if not exists back_cover_image_path text,
  add column if not exists cover_brief text,
  add column if not exists back_cover_brief text,
  add column if not exists back_blurb text,
  add column if not exists spine_color text;
