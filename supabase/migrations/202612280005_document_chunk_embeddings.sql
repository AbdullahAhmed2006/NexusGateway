-- VR-02 embedding storage: per-chunk vectors for hybrid BM25 + vector
-- ranking. The default provider is a local deterministic hashed n-gram
-- TF vector (lexical, 384 dimensions) -- NOT all-MiniLM and NOT ChromaDB.
-- Dimensions match all-MiniLM-L6-v2 so a hosted model swap keeps the same
-- column shape; embedding_model records which vector space each row
-- belongs to and code ignores/recomputes vectors from any other space.
-- Plain real[] (no pgvector dependency): cosine runs in the application
-- over owner-scoped chunks. Code detects these columns before using them,
-- so deploying code before this migration keeps hybrid ranking with
-- on-the-fly vectors instead of failing hosted document routes.
-- Idempotent: local PGlite re-executes migrations on every connect.
ALTER TABLE nexus.document_chunks
  ADD COLUMN IF NOT EXISTS embedding real[],
  ADD COLUMN IF NOT EXISTS embedding_model text,
  ADD COLUMN IF NOT EXISTS embedding_dimensions integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'document_chunks_embedding_shape'
      AND conrelid = 'nexus.document_chunks'::regclass
  ) THEN
    ALTER TABLE nexus.document_chunks
      ADD CONSTRAINT document_chunks_embedding_shape CHECK (
        (embedding IS NULL AND embedding_model IS NULL AND embedding_dimensions IS NULL)
        OR (embedding IS NOT NULL AND embedding_model IS NOT NULL
            AND embedding_dimensions IS NOT NULL AND embedding_dimensions >= 1
            AND cardinality(embedding) = embedding_dimensions)
      );
  END IF;
END $$;
