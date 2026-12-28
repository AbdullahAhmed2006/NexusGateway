/**
 * VR-02 embedding provider seam.
 *
 * Honest scope: the default provider below is a LOCAL, DETERMINISTIC,
 * LEXICAL vectoriser — hashed word/character n-gram features with sublinear
 * term frequency, light stemming and L2 normalisation. It is NOT
 * all-MiniLM, NOT a transformer, NOT ChromaDB and it learns no semantics:
 * it cannot match true synonyms it has never seen ("pay" vs "invoice"
 * only meet if some character n-grams coincide). What it does add over
 * BM25 alone is morphological tolerance (deploy / deploying / deployment,
 * invoice / invoicing) and a cosine signal that is less sensitive to exact
 * term repetition, fused with BM25 by reciprocal-rank fusion.
 *
 * The 384 dimensions deliberately match all-MiniLM-L6-v2 so stored vectors
 * keep the same shape when a real model is swapped in. To swap:
 *   1. Implement EmbeddingProvider against the hosted model (an embedding
 *      API, a model host running all-MiniLM, or @huggingface/transformers
 *      in a worker — see docs/vr02-embeddings.md for why that dependency
 *      is not bundled today).
 *   2. Give it a new `id` (stored vectors whose model id or dimension
 *      count does not match the active provider are ignored and recomputed
 *      on the fly, so a swap never silently mixes vector spaces).
 *   3. Re-index documents (replaceDocumentChunks rewrites vectors) and
 *      re-run `npm run evaluate:retrieval` before claiming quality.
 *   4. Optionally move cosine search into pgvector/ChromaDB once the
 *      owner-scoped chunk count makes in-app scoring the bottleneck;
 *      chunk IDs and citations do not change either way.
 */
export interface EmbeddingProvider {
  /** Stable id stored beside each vector; bump it when the space changes. */
  readonly id: string;
  /** Human-readable model name for traces/docs. Must not overclaim. */
  readonly model: string;
  readonly dimensions: number;
  /** Embed a batch of texts. Hosted providers are async; local is sync. */
  embed(texts: string[]): Promise<number[][]>;
}

export const localEmbeddingDimensions = 384;

const stopWords = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "is",
  "it", "of", "on", "or", "that", "the", "this", "to", "was", "were", "with",
  "how", "what", "when", "where", "which", "who", "why", "do", "does", "did",
  "i", "we", "you", "my", "our", "your", "me", "us", "can", "could", "should",
]);

export function embeddingTokens(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? [])
    .filter((term) => term.length > 1 && !stopWords.has(term));
}

/**
 * Light suffix stemming for the vector features only (BM25 keeps exact
 * terms, so the lexical baseline stays comparable). Deliberately small:
 * it folds common English inflections, nothing more.
 */
export function stem(term: string): string {
  let word = term.replace(/[-_]+/g, "");
  if (word.length > 5 && word.endsWith("ies")) word = `${word.slice(0, -3)}y`;
  else if (word.length > 6 && word.endsWith("ing")) word = word.slice(0, -3);
  else if (word.length > 5 && word.endsWith("ed")) word = word.slice(0, -2);
  else if (word.length > 5 && word.endsWith("es")) word = word.slice(0, -2);
  else if (word.length > 4 && word.endsWith("s") && !word.endsWith("ss")) word = word.slice(0, -1);
  if (word.length > 6 && word.endsWith("ment")) word = word.slice(0, -4);
  if (word.length > 5 && word.endsWith("e")) word = word.slice(0, -1);
  return word;
}

/** FNV-1a 32-bit: stable across processes/platforms, no seed to drift. */
function hashFeature(feature: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < feature.length; index++) {
    hash ^= feature.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function features(text: string): Map<string, { count: number; weight: number }> {
  const tokens = embeddingTokens(text).map(stem);
  const counts = new Map<string, { count: number; weight: number }>();
  const add = (feature: string, weight: number) => {
    const entry = counts.get(feature) ?? { count: 0, weight };
    entry.count += 1;
    counts.set(feature, entry);
  };
  tokens.forEach((token, index) => {
    add(`w:${token}`, 2.5);
    if (index > 0) add(`b:${tokens[index - 1]} ${token}`, 1.2);
    // Character 3-5 grams over the padded stem give partial credit for
    // morphological variants and typos that exact-term BM25 misses.
    const padded = `^${token}$`;
    for (const size of [3, 4, 5]) {
      for (let start = 0; start + size <= padded.length; start++) {
        add(`c:${padded.slice(start, start + size)}`, 0.12);
      }
    }
  });
  return counts;
}

/**
 * Deterministic hashed TF vector: signed hashing into `dimensions`
 * buckets, sublinear TF (1 + log count), L2-normalised so cosine is a
 * plain dot product. Same input always yields the same vector.
 */
export function localEmbed(text: string, dimensions = localEmbeddingDimensions): number[] {
  const vector = new Array<number>(dimensions).fill(0);
  for (const [feature, { count, weight }] of features(text)) {
    const hash = hashFeature(feature);
    const bucket = hash % dimensions;
    const sign = (hash & 0x80000000) === 0 ? 1 : -1;
    // Sublinear TF on the occurrence count; the feature-type weight
    // scales the result (folding it into the count would flip signs
    // for weights below 1/e).
    vector[bucket] += sign * weight * (1 + Math.log(count));
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (norm > 0) for (let index = 0; index < dimensions; index++) vector[index] /= norm;
  return vector;
}

export const localEmbeddingProvider: EmbeddingProvider & {
  embedSync(texts: string[]): number[][];
} = {
  id: "hashed-ngram-tf-v1",
  model: "Local hashed n-gram TF vector (lexical, not MiniLM)",
  dimensions: localEmbeddingDimensions,
  embedSync(texts: string[]): number[][] {
    return texts.map((text) => localEmbed(text, this.dimensions));
  },
  async embed(texts: string[]): Promise<number[][]> {
    return this.embedSync(texts);
  },
};

/** Cosine similarity; vectors from providers are expected L2-normalised,
 *  but normalise defensively so stored/hosted vectors cannot skew scores. */
export function cosineSimilarity(left: number[], right: number[]): number {
  if (!left.length || left.length !== right.length) return 0;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index++) {
    dot += left[index] * right[index];
    leftNorm += left[index] * left[index];
    rightNorm += right[index] * right[index];
  }
  if (!leftNorm || !rightNorm) return 0;
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

/** A stored vector is only trusted in the active provider's own space. */
export function usableStoredVector(
  vector: number[] | null | undefined,
  modelId: string | null | undefined,
  provider: EmbeddingProvider,
): vector is number[] {
  return Array.isArray(vector)
    && vector.length === provider.dimensions
    && modelId === provider.id
    && vector.every((value) => Number.isFinite(value));
}
