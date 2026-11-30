CREATE TABLE address_change.flat_file_sequence (
  partner_id uuid NOT NULL REFERENCES address_change.partner_system(partner_id),
  file_date date NOT NULL,
  last_sequence integer NOT NULL CHECK (last_sequence > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL DEFAULT CURRENT_USER,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL DEFAULT CURRENT_USER,
  PRIMARY KEY (partner_id, file_date)
);

COMMENT ON TABLE address_change.flat_file_sequence IS
  'Independent partner/day filename sequence high-water mark; retained when flat-file batches are purged.';

INSERT INTO address_change.flat_file_sequence
  (partner_id, file_date, last_sequence)
SELECT partner_id, file_date, MAX(batch_sequence)
FROM address_change.flat_file_batch
GROUP BY partner_id, file_date;
