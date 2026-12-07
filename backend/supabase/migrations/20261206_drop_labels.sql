-- Calendar colour labels are gone: a campaign gives an event its colour. Reference only.
-- Lossy: the label names on events and the label list (names, colours, visibility) are dropped.
alter table calendar_events drop column if exists label;
drop table if exists calendar_settings;
