-- The auto-schedule switch is gone: a post with caption, file, platform and day is queued by itself. Reference only.
alter table calendar_slots drop column if exists auto;
