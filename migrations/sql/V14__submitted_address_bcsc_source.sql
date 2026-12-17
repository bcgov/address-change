ALTER TABLE address_change.submitted_address
  ADD COLUMN old_bcsc_address text;

COMMENT ON COLUMN address_change.submitted_address.old_bcsc_address IS
  'Address string exactly as supplied by BC Services Card (street_address claim), before any splitting or standardization.';
