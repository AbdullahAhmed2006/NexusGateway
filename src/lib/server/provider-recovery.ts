import type { CodeOutput, CodeProvider } from "./providers.ts";

export class ProviderFailure extends Error {
  readonly category: "format" | "unavailable" | "timed-out" | "consent";
  constructor(category: "format" | "unavailable" | "timed-out" | "consent") {
    super("The configured model did not finish this task.");
    this.category = category;
  }
}

export type ProviderRecoveryResult =
  | { ok: true; adapter: CodeProvider; output: CodeOutput; repair: boolean }
  | { ok: false; adapter: CodeProvider; failure: ProviderFailure["category"] };

type RecoveryOptions = {
  initial: CodeProvider;
  deadline: number;
  attempt: (adapter: CodeProvider, repair: boolean) => Promise<CodeOutput>;
  canFallback: (adapter: CodeProvider) => Promise<boolean>;
  selectFallback: (adapter: CodeProvider) => Promise<CodeProvider | null>;
  now?: () => number;
};

// SCRUM-57 / IR-08: category-based provider recovery. Format failures get
// one repair retry on the same provider. Unavailable non-external providers
// may fall back only when the caller confirms remote consent still permits
// it. Consent/timeout failures do not retry or fall back.
export async function runProviderRecovery(options: RecoveryOptions): Promise<ProviderRecoveryResult> {
  const now = options.now ?? Date.now;
  let adapter = options.initial;
  let repair = false;
  let failure: ProviderFailure["category"] = "unavailable";

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const output = await options.attempt(adapter, repair);
      return { ok: true, adapter, output, repair };
    } catch (error) {
      if (!(error instanceof ProviderFailure)) throw error;
      failure = error.category;
      if (attempt === 1 || now() >= options.deadline) break;
      if (failure === "format") {
        repair = true;
        continue;
      }
      if (failure !== "unavailable" || adapter.entry.environment === "external") break;
      if (!await options.canFallback(adapter)) break;
      const fallback = await options.selectFallback(adapter);
      if (!fallback) break;
      adapter = fallback;
    }
  }

  return { ok: false, adapter, failure };
}
