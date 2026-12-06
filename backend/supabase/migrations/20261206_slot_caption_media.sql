-- Planned posts: caption, a linked poster/video file and the automatic-scheduling switch,
-- and a 'scheduled' status between 'ready' and 'done'. Reference only (the desktop app is local).
alter table calendar_slots add column if not exists caption text not null default '' check (char_length(caption) <= 2200);
alter table calendar_slots add column if not exists media_url text not null default '' check (char_length(media_url) <= 500);
alter table calendar_slots add column if not exists media_name text not null default '' check (char_length(media_name) <= 120);
alter table calendar_slots add column if not exists auto boolean not null default false;
alter table calendar_slots drop constraint if exists calendar_slots_status_check;
alter table calendar_slots add constraint calendar_slots_status_check check (status in ('idea', 'draft', 'ready', 'scheduled', 'done'));
