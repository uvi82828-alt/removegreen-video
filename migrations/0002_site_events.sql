-- Add the consented, tab-scoped visit identifier to existing site event tables.
ALTER TABLE shipsite_events ADD COLUMN sid TEXT;
