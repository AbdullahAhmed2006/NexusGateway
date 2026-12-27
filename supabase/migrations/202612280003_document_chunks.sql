-- VR-02 interim retrieval index: overlapping document chunks ranked with
-- BM25 in the application. This is NOT an embedding/vector index; no
-- embedding model, ChromaDB or 384-dimensional vector exists yet. When the
-- embedding hosting decision is made (pgvector, ChromaDB service or an
-- embedding API), vectors attach to these chunk rows so chunk IDs and
-- citations keep resolving. Code detects this table before using it, so
-- deploying code before this migration keeps the tsvector behaviour.
CREATE TABLE IF NOT EXISTS nexus.document_chunks (
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES nexus.documents ON DELETE CASCADE,
  chunk_id text NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 1),
  section text,
  start_line integer NOT NULL CHECK (start_line >= 1),
  end_line integer NOT NULL CHECK (end_line >= start_line),
  start_offset integer NOT NULL CHECK (start_offset >= 0),
  end_offset integer NOT NULL CHECK (end_offset >= start_offset),
  word_count integer NOT NULL CHECK (word_count >= 1),
  content text NOT NULL,
  index_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, chunk_id),
  UNIQUE (owner_id, document_id, ordinal)
);
CREATE INDEX IF NOT EXISTS document_chunks_owner_document_idx
  ON nexus.document_chunks (owner_id, document_id, ordinal);

ALTER TABLE nexus.document_chunks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS access_own ON nexus.document_chunks;
CREATE POLICY access_own ON nexus.document_chunks TO nexus_owner
  USING (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON nexus.document_chunks TO nexus_owner;
