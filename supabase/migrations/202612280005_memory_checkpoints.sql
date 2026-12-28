-- SM-08 memory checkpoints: owner-scoped snapshots of a thread's
-- two-tier memory (Tier 1 facts + Tier 2 Structured State Object) that
-- can be restored later. Conversation turns themselves are not rewound;
-- only the memory state is. Code detects this table before using it
-- (hasCheckpointTable), so deploying before this migration keeps the
-- previous behaviour and the checkpoint routes report unavailable.
CREATE TABLE IF NOT EXISTS nexus.memory_checkpoints (
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  checkpoint_id uuid NOT NULL,
  thread_id uuid NOT NULL,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 100),
  snapshot jsonb NOT NULL,
  fact_count integer NOT NULL CHECK (fact_count >= 0),
  has_state boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, checkpoint_id),
  FOREIGN KEY (owner_id, thread_id) REFERENCES nexus.threads (owner_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS memory_checkpoints_owner_thread_idx
  ON nexus.memory_checkpoints (owner_id, thread_id, created_at DESC);

ALTER TABLE nexus.memory_checkpoints ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS access_own ON nexus.memory_checkpoints;
CREATE POLICY access_own ON nexus.memory_checkpoints TO nexus_owner
  USING (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON nexus.memory_checkpoints TO nexus_owner;
