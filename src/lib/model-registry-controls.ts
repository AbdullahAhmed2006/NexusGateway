/**
 * UI-06 (SCRUM-86) admin/analytics controls for the model registry.
 *
 * Pure helpers over the real `/api/models` payload only: filtering,
 * sorting and summary counts are derived from registry entries the server
 * actually returned. Nothing here invents usage, billing or admin actions —
 * the registry is read-only and there is no admin role in this build, so
 * the controls only narrow and summarise what is already shown.
 */

export type RegistryModel = {
  id: string;
  version: string;
  provider: string;
  model: string;
  intents: string[];
  status: string;
  environment: string;
};

export type RegistryFilters = {
  query: string;
  intent: string; // "all" or one intent present in the data
  status: string; // "all" or one status present in the data
  environment: string; // "all" or one environment present in the data
  sort: "id" | "provider" | "status";
};

export const defaultRegistryFilters: RegistryFilters = {
  query: "",
  intent: "all",
  status: "all",
  environment: "all",
  sort: "id",
};

/** Distinct values actually present in the registry, sorted for stable UI. */
export function registryOptions(models: RegistryModel[], field: "intents" | "status" | "environment"): string[] {
  const values = new Set<string>();
  for (const model of models) {
    if (field === "intents") model.intents.forEach((intent) => values.add(intent));
    else values.add(model[field]);
  }
  return [...values].sort((a, b) => a.localeCompare(b));
}

export function filterRegistry<T extends RegistryModel>(models: T[], filters: RegistryFilters): T[] {
  const query = filters.query.trim().toLowerCase();
  const shown = models.filter((model) => {
    if (filters.intent !== "all" && !model.intents.includes(filters.intent)) return false;
    if (filters.status !== "all" && model.status !== filters.status) return false;
    if (filters.environment !== "all" && model.environment !== filters.environment) return false;
    if (!query) return true;
    const haystack = [model.id, model.version, model.provider, model.model, model.status, model.environment, ...model.intents]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });
  const key = (model: RegistryModel) =>
    filters.sort === "provider" ? `${model.provider} ${model.id}` : filters.sort === "status" ? `${model.status} ${model.id}` : model.id;
  return [...shown].sort((a, b) => key(a).localeCompare(key(b)) || a.version.localeCompare(b.version));
}

export type RegistrySummary = {
  total: number;
  shown: number;
  byStatus: Array<{ label: string; count: number }>;
  byEnvironment: Array<{ label: string; count: number }>;
  intentsCovered: string[];
};

function counts(models: RegistryModel[], field: "status" | "environment") {
  const map = new Map<string, number>();
  for (const model of models) map.set(model[field], (map.get(model[field]) ?? 0) + 1);
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([label, count]) => ({ label, count }));
}

/** Summary counts describe the full registry; `shown` is the filtered size. */
export function registrySummary(models: RegistryModel[], shown: number): RegistrySummary {
  return {
    total: models.length,
    shown,
    byStatus: counts(models, "status"),
    byEnvironment: counts(models, "environment"),
    intentsCovered: registryOptions(models, "intents"),
  };
}

export function registryResultLabel(summary: RegistrySummary): string {
  if (!summary.total) return "No routing profiles in the registry.";
  return `Showing ${summary.shown} of ${summary.total} routing profile${summary.total === 1 ? "" : "s"}.`;
}
