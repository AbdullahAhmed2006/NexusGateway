-- VR-05 document removal lifecycle. Code detects these columns before using
-- them, so deploying code before this migration keeps the previous hard-delete
-- behaviour instead of breaking hosted document routes.
ALTER TABLE nexus.documents
  ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS deleting_at timestamptz,
  ADD COLUMN IF NOT EXISTS cleanup_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cleanup_report jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'documents_state_check'
  ) THEN
    ALTER TABLE nexus.documents
      ADD CONSTRAINT documents_state_check CHECK (state IN ('active', 'deleting', 'deleted'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS documents_owner_state_idx
  ON nexus.documents (owner_id, state, created_at DESC);
