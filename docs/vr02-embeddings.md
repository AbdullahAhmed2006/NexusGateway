# VR-02 embeddings: what exists, what does not, and the swap path

## What exists now

Document retrieval is **hybrid**: BM25 over owner-scoped chunks fused with
cosine similarity over a **local deterministic vector**, combined by
reciprocal-rank fusion (BM25 weight 0.65, vector weight 0.35, RRF k=60).
A vector-only hit needs cosine ≥ 0.12 (`vectorScoreFloor`) to enter the
results, so weak lexical noise does not surface as evidence.

The local provider (`src/lib/server/embeddings.ts`, id
`hashed-ngram-tf-v1`) is a hashed feature vector:

- word unigrams + bigrams + character 3–5-grams over lightly stemmed
  tokens (deploy / deploying / deployment fold together),
- signed FNV-1a hashing into **384 dimensions**,
- sublinear term frequency (`weight × (1 + log count)`),
- L2 normalisation, so cosine is a dot product.

It is deterministic (same text → same vector, no seed, no network, no
model download) and adds morphological tolerance BM25 lacks: on the
synthetic fixture (`npm run evaluate:retrieval`) paraphrase Recall@5 is
0.923 hybrid vs 0.769 BM25-only, with the main query set at 1.000.

Vectors are stored per chunk (`embedding real[]`, `embedding_model`,
`embedding_dimensions`; migration
`202612280005_document_chunk_embeddings.sql`). Code detects those columns:
a hosted schema that has not applied the migration still gets hybrid
ranking with vectors computed on the fly from chunk text. Stored vectors
are only trusted when their model id **and** dimension count match the
active provider; anything else is ignored and recomputed, so two vector
spaces are never silently mixed.

## What this is NOT

- **Not all-MiniLM.** No transformer runs anywhere in this slice. The
  vector is lexical: it has no learned semantics and cannot match true
  synonyms. The fixture keeps one such query on purpose — "time off
  requests" does not retrieve the Leave section — and the evaluation
  reports that miss instead of hiding it.
- **Not ChromaDB / pgvector.** Cosine runs in the application over the
  owner's chunks (the pre-existing scale limit: all owner chunks are
  loaded per search). No vector database is configured.
- **Not a semantic-quality claim.** Recall numbers are from a small
  synthetic labelled fixture, not user documents.

## Why not bundle all-MiniLM now

Assessed and deferred, not overlooked: running all-MiniLM-L6-v2 in-process
(e.g. `@huggingface/transformers`) means a new heavy dependency
(onnxruntime native binaries), a ~23 MB quantized / ~90 MB full model
download at first use or bundled into the deployment, cold-start latency
on serverless hosting, and memory headroom this deployment has not
budgeted. That trade is worth making deliberately with the hosting
decision (below), not as a side effect of this slice. The provider seam
means no retrieval code changes when it happens.

## Swapping in a hosted embedding model

1. Implement `EmbeddingProvider` (`embeddings.ts`) against the chosen
   host: an embedding API, a model host running all-MiniLM, or
   `@huggingface/transformers` in a worker. Give it a new `id`
   (e.g. `all-minilm-l6-v2@hosted`) and its true `dimensions`
   (384 for MiniLM, which is why the local vector uses 384).
2. Pass that provider to `searchDocumentChunks` / `replaceDocumentChunks`
   (both already accept one; the local provider is the default).
   `rankChunksWithProvider` batches query + unstored chunks into one
   `embed` call; stored vectors from the old space are recomputed
   automatically because their model id no longer matches.
3. Re-index existing documents so stored vectors move to the new space
   (re-running document indexing rewrites chunk vectors), then re-run
   `npm run evaluate:retrieval` and record the new numbers before
   claiming any semantic quality. Update the trace label in
   `src/lib/server/chat.ts` and this document in the same change.
4. Decide the store at the same time: keep in-app cosine while owner
   chunk counts are small, or move to pgvector in Supabase / a ChromaDB
   service when they are not. Chunk IDs and VR-03/VR-07 citations are
   unaffected either way. This is the open "Embedding hosting decision"
   in `docs/production-readiness-checklist.md`.

Consent note: document indexing consent already gates this path; a hosted
embedding API would additionally send chunk text to that provider, which
needs the same remote-processing consent treatment as model calls before
it is enabled.
