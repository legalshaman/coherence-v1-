-- Shared comments on SRA organisation profile pages (Legal Shaman intake app).
CREATE TABLE IF NOT EXISTS sra_organisation_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sra_id VARCHAR(64) NOT NULL,
  author_name VARCHAR(80) NOT NULL DEFAULT 'Anonymous',
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sra_organisation_comments_body_len CHECK (char_length(body) BETWEEN 1 AND 2000)
);

CREATE INDEX IF NOT EXISTS sra_organisation_comments_sra_id_created_at_idx
  ON sra_organisation_comments (sra_id, created_at DESC);
