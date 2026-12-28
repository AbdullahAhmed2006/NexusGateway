type SelectableProvider = {
  entry: { id: string; environment: string };
};

// SCRUM-16: single-provider selection is ordered and consent-gated.
// External providers are skipped unless remote use is allowed, excluded
// providers are never reselected for fallback, and a provider is chosen
// only after its health/model ping succeeds.
export async function chooseCodeProvider<T extends SelectableProvider>(
  candidates: readonly (T | null)[],
  allowRemote: boolean,
  ping: (candidate: T) => Promise<boolean>,
  exclude?: string,
): Promise<T | null> {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (!allowRemote && candidate.entry.environment === "external") continue;
    if (candidate.entry.id === exclude) continue;
    if (await ping(candidate)) return candidate;
  }
  return null;
}
