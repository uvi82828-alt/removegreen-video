ALTER TABLE transparent_exports ADD COLUMN encoder_route TEXT CHECK (encoder_route IN ('vps','modal'));
