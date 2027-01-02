import { createHash, scryptSync } from "node:crypto";

// IR-03: multi-provider key pool and routing.
//
// Keys come only from comma-separated server environment lists
// (NEXUS_GEMINI_KEYS, NEXUS_GROQ_KEYS, NEXUS_CEREBRAS_KEYS,
// NEXUS_SAMBANOVA_KEYS, NEXUS_OPENROUTER_KEYS) — comma-separated lists,
// so multiple keys per provider rotate automatically on 429/cooldown. Key values
// are held in memory for dispatch and are never logged, metered, or
// exposed in snapshots: every external surface uses a masked key id
// (provider + position + short hash). With no keys configured the pool
// is inert and callers keep their previous behaviour.
//
// State (in-flight, RPM/RPD windows, cooldowns, queue) is in-memory and
// therefore per server instance. That is the documented Sprint 1-3
// scope; a shared store (e.g. Redis) is the multi-instance follow-up.

export type PoolProviderId = "gemini" | "groq" | "cerebras" | "sambanova" | "openrouter";
export type PoolCapability = "code" | "chat" | "document" | "image" | "search";
export type PoolCostTier = "free-tier" | "paid";

export type ProviderRegistryEntry = {
  id: PoolProviderId;
  displayName: string;
  envVar: "NEXUS_GEMINI_KEYS" | "NEXUS_GROQ_KEYS" | "NEXUS_CEREBRAS_KEYS" | "NEXUS_SAMBANOVA_KEYS" | "NEXUS_OPENROUTER_KEYS";
  model: string;
  /** OpenAI-compatible chat-completions base URL. */
  baseUrl: string;
  capabilities: readonly PoolCapability[];
  costTier: PoolCostTier;
  contextLimit: number;
  /** Conservative per-key defaults; verify against the provider dashboard. */
  defaultRpm: number;
  defaultRpd: number;
  defaultMaxInFlight: number;
};

export const providerRegistry: readonly ProviderRegistryEntry[] = [
  {
    id: "gemini",
    displayName: "Gemini",
    envVar: "NEXUS_GEMINI_KEYS",
    model: "gemini-3.5-flash-lite",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    // Gemini is the primary provider: chat, coding, image generation
    // and grounded search all start here; Groq/OpenRouter are fallback.
    capabilities: ["code", "chat", "document", "image", "search"],
    costTier: "free-tier",
    contextLimit: 1_000_000,
    defaultRpm: 15,
    defaultRpd: 500,
    defaultMaxInFlight: 2,
  },
  {
    id: "groq",
    displayName: "Groq",
    envVar: "NEXUS_GROQ_KEYS",
    model: "llama-3.3-70b-versatile",
    baseUrl: "https://api.groq.com/openai/v1",
    capabilities: ["code", "chat"],
    costTier: "free-tier",
    contextLimit: 131_072,
    defaultRpm: 30,
    defaultRpd: 1000,
    defaultMaxInFlight: 2,
  },
  {
    id: "cerebras",
    displayName: "Cerebras",
    envVar: "NEXUS_CEREBRAS_KEYS",
    model: "llama-3.3-70b",
    baseUrl: "https://api.cerebras.ai/v1",
    capabilities: ["code", "chat"],
    costTier: "free-tier",
    contextLimit: 131_072,
    defaultRpm: 30,
    defaultRpd: 1000,
    defaultMaxInFlight: 2,
  },
  {
    id: "sambanova",
    displayName: "SambaNova",
    envVar: "NEXUS_SAMBANOVA_KEYS",
    model: "Meta-Llama-3.3-70B-Instruct",
    baseUrl: "https://api.sambanova.ai/v1",
    capabilities: ["code", "chat"],
    costTier: "free-tier",
    contextLimit: 131_072,
    defaultRpm: 20,
    defaultRpd: 200,
    defaultMaxInFlight: 2,
  },
  {
    id: "openrouter",
    displayName: "OpenRouter",
    envVar: "NEXUS_OPENROUTER_KEYS",
    model: "openrouter/free",
    baseUrl: "https://openrouter.ai/api/v1",
    capabilities: ["code", "chat"],
    costTier: "free-tier",
    contextLimit: 200_000,
    defaultRpm: 20,
    defaultRpd: 50,
    defaultMaxInFlight: 2,
  },
];

export function parseKeyList(raw: string | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const part of raw.split(",")) {
    const key = part.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

const maskedKeyIdCache = new Map<string, string>();

/**
 * Masked identifier safe for logs, metering, UI and consent binding.
 * Derived with scrypt (a slow KDF) rather than a fast hash, so a leaked
 * masked id cannot be brute-forced back to the API key cheaply. Results
 * are cached per key, so the KDF cost is paid once per configured key,
 * never per request. Shape is unchanged: provider-position-8hex.
 */
export function maskedKeyId(provider: PoolProviderId, key: string, index: number): string {
  const cacheKey = `${provider}:${index}:${key}`;
  const cached = maskedKeyIdCache.get(cacheKey);
  if (cached) return cached;
  const digest = scryptSync(key, `nexus-masked-key:${provider}:${index}`, 32, {
    N: 16384, r: 8, p: 1,
  }).toString("hex").slice(0, 8);
  const masked = `${provider}-${index + 1}-${digest}`;
  maskedKeyIdCache.set(cacheKey, masked);
  return masked;
}

export class PoolHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;
  /** Sanitised provider error detail (never a key); e.g. quota limit 0. */
  readonly providerDetail?: string;
  constructor(status: number, retryAfterMs?: number, providerDetail?: string) {
    super(status === 0 ? "Provider request failed before a response." : `Provider returned HTTP ${status}.`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.providerDetail = providerDetail;
  }
}

export class PoolQuotaError extends Error {
  readonly reason: string;
  readonly retryAfterMs?: number;
  constructor(reason: string, retryAfterMs?: number) {
    super(reason);
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}

export class PoolQueueTimeoutError extends Error {
  constructor() {
    super("All configured model providers are busy and the queue wait timed out.");
  }
}

export class PoolUnavailableError extends Error {
  constructor(message = "No provider pool keys are configured.") {
    super(message);
  }
}

export type QuotaDecision =
  | { allowed: true }
  | { allowed: false; reason: string; retryAfterMs?: number };

/**
 * Per-user quota checked before any pool allocation, so one user cannot
 * drain the shared pool. Implementations may record the request when
 * they allow it (check-and-record) to stay race-free.
 */
export interface UserQuotaChecker {
  check(userId: string): Promise<QuotaDecision> | QuotaDecision;
}

export class InMemoryUserQuota implements UserQuotaChecker {
  private readonly rpm: number;
  private readonly rpd: number;
  private readonly now: () => number;
  private readonly users = new Map<string, { minute: number[]; day: string; dayCount: number }>();

  constructor(options: { rpm?: number; rpd?: number; now?: () => number } = {}) {
    this.rpm = options.rpm ?? 20;
    this.rpd = options.rpd ?? Number.POSITIVE_INFINITY;
    this.now = options.now ?? Date.now;
  }

  check(userId: string): QuotaDecision {
    const now = this.now();
    const day = new Date(now).toISOString().slice(0, 10);
    let entry = this.users.get(userId);
    if (!entry || entry.day !== day) {
      entry = { minute: [], day, dayCount: 0 };
      this.users.set(userId, entry);
    }
    entry.minute = entry.minute.filter((at) => at > now - 60_000);
    if (entry.minute.length >= this.rpm) {
      return {
        allowed: false,
        reason: "Your per-minute model request quota has been reached. Try again shortly.",
        retryAfterMs: Math.max(0, entry.minute[0] + 60_000 - now),
      };
    }
    if (entry.dayCount >= this.rpd) {
      return { allowed: false, reason: "Your daily model request quota has been reached. Try again later." };
    }
    entry.minute.push(now);
    entry.dayCount += 1;
    if (this.users.size > 10_000) {
      for (const [id, value] of this.users) {
        if (value.day !== day && value.minute.length === 0) this.users.delete(id);
      }
    }
    return { allowed: true };
  }
}

export type MeteringStatus = "ok" | "rate-limited" | "server-error" | "client-error" | "error" | "quota-denied" | "queue-timeout";

export type MeteringEvent = {
  at: string;
  provider: PoolProviderId | null;
  model: string | null;
  maskedKeyId: string | null;
  /** Hashed user reference; never the raw user id, never a key value. */
  userRef: string;
  latencyMs: number;
  status: MeteringStatus;
  httpStatus?: number;
  tokens?: { prompt?: number; completion?: number; total?: number };
};

export type MeteringSink = (event: MeteringEvent) => void;

export type PoolKeySnapshot = {
  maskedKeyId: string;
  inFlight: number;
  maxInFlight: number;
  rpmUsed: number;
  rpmLimit: number;
  rpdUsed: number;
  rpdLimit: number;
  cooldownUntil: string | null;
  health: "healthy" | "cooldown" | "degraded";
  lastError: string | null;
};

export type PoolSnapshot = {
  configured: boolean;
  queueLength: number;
  providers: {
    id: PoolProviderId;
    displayName: string;
    model: string;
    capabilities: readonly PoolCapability[];
    costTier: PoolCostTier;
    contextLimit: number;
    keys: PoolKeySnapshot[];
  }[];
};

export type LeaseOutcome =
  | { kind: "ok" }
  | { kind: "rate-limited"; retryAfterMs?: number }
  | { kind: "server-error" }
  | { kind: "client-error" }
  | { kind: "aborted" };

export type PoolLease = {
  provider: PoolProviderId;
  displayName: string;
  model: string;
  baseUrl: string;
  maskedKeyId: string;
  /** Server-internal only: pass to the provider request, never log it. */
  apiKey: string;
  release: (outcome?: LeaseOutcome) => void;
};

export type AcquireRequest = {
  userId: string;
  capability?: PoolCapability;
  excludeMaskedKeyIds?: ReadonlySet<string>;
  /** Soft exclusion: preferred for 5xx provider fallback, relaxed if no alternative. */
  avoidProviders?: ReadonlySet<PoolProviderId>;
  onlyProviders?: ReadonlySet<PoolProviderId>;
  timeoutMs?: number;
  /** Per-model quota retry: ignore key cooldown (different model bucket). */
  ignoreCooldown?: boolean;
};

export type ExecuteRequest = {
  userId: string;
  capability?: PoolCapability;
  onlyProviders?: ReadonlySet<PoolProviderId>;
  maxAttempts?: number;
  queueTimeoutMs?: number;
  ignoreCooldown?: boolean;
};

export type ExecuteResult<T> = {
  value: T;
  provider: PoolProviderId;
  model: string;
  maskedKeyId: string;
  attempts: number;
};

export type ProviderPoolOptions = {
  env?: Record<string, string | undefined>;
  limits?: Partial<Record<PoolProviderId, { rpm?: number; rpd?: number; maxInFlight?: number }>>;
  now?: () => number;
  queueTimeoutMs?: number;
  maxQueueLength?: number;
  /** Waiters older than this are served strictly in arrival order. */
  fairAgingMs?: number;
  defaultCooldownMs?: number;
  failureCooldownMs?: number;
  meteringSink?: MeteringSink;
  quotaChecker?: UserQuotaChecker;
};

type KeyState = {
  entry: ProviderRegistryEntry;
  providerOrder: number;
  index: number;
  apiKey: string;
  maskedKeyId: string;
  rpmLimit: number;
  rpdLimit: number;
  maxInFlight: number;
  inFlight: number;
  minute: number[];
  day: string;
  dayCount: number;
  cooldownUntil: number;
  consecutiveFailures: number;
  lastError: string | null;
};

type Waiter = {
  seq: number;
  userId: string;
  request: AcquireRequest;
  enqueuedAt: number;
  resolve: (lease: PoolLease) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const defaultMeteringSink: MeteringSink = (event) => {
  console.info(JSON.stringify({ event: "provider-pool", ...event }));
};

export class ProviderPool {
  private readonly keys: KeyState[] = [];
  private readonly now: () => number;
  private readonly queueTimeoutMs: number;
  private readonly maxQueueLength: number;
  private readonly fairAgingMs: number;
  private readonly defaultCooldownMs: number;
  private readonly failureCooldownMs: number;
  private readonly meteringSink: MeteringSink;
  private readonly quotaChecker?: UserQuotaChecker;
  private readonly queue: Waiter[] = [];
  private readonly userInFlight = new Map<string, number>();
  private readonly userLastGrantSeq = new Map<string, number>();
  private readonly meteringLog: MeteringEvent[] = [];
  private seq = 0;
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: ProviderPoolOptions = {}) {
    const env = options.env ?? process.env;
    this.now = options.now ?? Date.now;
    this.queueTimeoutMs = options.queueTimeoutMs ?? 15_000;
    this.maxQueueLength = options.maxQueueLength ?? 100;
    this.fairAgingMs = options.fairAgingMs ?? 5_000;
    this.defaultCooldownMs = options.defaultCooldownMs ?? 60_000;
    this.failureCooldownMs = options.failureCooldownMs ?? 15_000;
    this.meteringSink = options.meteringSink ?? defaultMeteringSink;
    this.quotaChecker = options.quotaChecker;
    providerRegistry.forEach((entry, providerOrder) => {
      const limits = options.limits?.[entry.id];
      parseKeyList(env[entry.envVar]).forEach((apiKey, index) => {
        this.keys.push({
          entry,
          providerOrder,
          index,
          apiKey,
          maskedKeyId: maskedKeyId(entry.id, apiKey, index),
          rpmLimit: limits?.rpm ?? entry.defaultRpm,
          rpdLimit: limits?.rpd ?? entry.defaultRpd,
          maxInFlight: limits?.maxInFlight ?? entry.defaultMaxInFlight,
          inFlight: 0,
          minute: [],
          day: "",
          dayCount: 0,
          cooldownUntil: 0,
          consecutiveFailures: 0,
          lastError: null,
        });
      });
    });
  }

  get configured(): boolean {
    return this.keys.length > 0;
  }

  get totalKeys(): number {
    return this.keys.length;
  }

  keyCountFor(provider: PoolProviderId): number {
    return this.keys.filter((key) => key.entry.id === provider).length;
  }

  /**
   * Stable fingerprint of the configured external destinations (provider,
   * model, masked key ids). Used to bind user consent to this exact pool
   * configuration: adding or rotating keys changes it and consent must be
   * given again. Null when no keys are configured.
   */
  fingerprint(): string | null {
    if (!this.configured) return null;
    const material = this.keys.map((key) => `${key.entry.id}:${key.entry.model}:${key.maskedKeyId}`).join("|");
    return createHash("sha256").update(material).digest("hex");
  }

  snapshot(): PoolSnapshot {
    const now = this.now();
    return {
      configured: this.configured,
      queueLength: this.queue.length,
      providers: providerRegistry.map((entry) => ({
        id: entry.id,
        displayName: entry.displayName,
        model: entry.model,
        capabilities: entry.capabilities,
        costTier: entry.costTier,
        contextLimit: entry.contextLimit,
        keys: this.keys
          .filter((key) => key.entry.id === entry.id)
          .map((key) => {
            this.prune(key, now);
            return {
              maskedKeyId: key.maskedKeyId,
              inFlight: key.inFlight,
              maxInFlight: key.maxInFlight,
              rpmUsed: key.minute.length,
              rpmLimit: key.rpmLimit,
              rpdUsed: key.dayCount,
              rpdLimit: key.rpdLimit,
              cooldownUntil: key.cooldownUntil > now ? new Date(key.cooldownUntil).toISOString() : null,
              health: key.cooldownUntil > now ? "cooldown" : key.consecutiveFailures > 0 ? "degraded" : "healthy",
              lastError: key.lastError,
            } satisfies PoolKeySnapshot;
          }),
      })),
    };
  }

  recentMetering(limit = 50): MeteringEvent[] {
    return this.meteringLog.slice(-limit);
  }

  private prune(key: KeyState, now: number) {
    key.minute = key.minute.filter((at) => at > now - 60_000);
    const day = new Date(now).toISOString().slice(0, 10);
    if (key.day !== day) {
      key.day = day;
      key.dayCount = 0;
    }
  }

  private eligible(key: KeyState, request: AcquireRequest, now: number): boolean {
    if (request.capability && !key.entry.capabilities.includes(request.capability)) return false;
    if (request.onlyProviders && !request.onlyProviders.has(key.entry.id)) return false;
    if (request.excludeMaskedKeyIds?.has(key.maskedKeyId)) return false;
    this.prune(key, now);
    return (request.ignoreCooldown || key.cooldownUntil <= now)
      && key.inFlight < key.maxInFlight
      && key.minute.length < key.rpmLimit
      && key.dayCount < key.rpdLimit;
  }

  /**
   * Provider order dominates: Gemini (order 0) is always picked while
   * any of its keys is eligible, and Groq/OpenRouter only serve as
   * fallback when Gemini keys are cooling down, rate-limited, at a
   * window limit, saturated, or have just failed (execute() excludes
   * tried keys / avoids failed providers). Within one provider the
   * least-loaded key wins.
   */
  private score(key: KeyState): number {
    return key.providerOrder * 100
      + (key.inFlight / key.maxInFlight) * 4
      + (key.minute.length / key.rpmLimit) * 2
      + key.dayCount / key.rpdLimit
      + key.index * 0.001;
  }

  private pick(request: AcquireRequest): KeyState | null {
    const now = this.now();
    const candidates = this.keys.filter((key) => this.eligible(key, request, now));
    if (!candidates.length) return null;
    const preferred = request.avoidProviders?.size
      ? candidates.filter((key) => !request.avoidProviders!.has(key.entry.id))
      : candidates;
    const pool = preferred.length ? preferred : candidates;
    return pool.reduce((best, key) => (this.score(key) < this.score(best) ? key : best));
  }

  /** Earliest time a currently ineligible key may become eligible. */
  private earliestFreeAt(request: AcquireRequest): number | null {
    const now = this.now();
    let earliest: number | null = null;
    for (const key of this.keys) {
      if (request.capability && !key.entry.capabilities.includes(request.capability)) continue;
      if (request.onlyProviders && !request.onlyProviders.has(key.entry.id)) continue;
      if (request.excludeMaskedKeyIds?.has(key.maskedKeyId)) continue;
      this.prune(key, now);
      let freeAt = now;
      if (!request.ignoreCooldown && key.cooldownUntil > freeAt) freeAt = key.cooldownUntil;
      if (key.minute.length >= key.rpmLimit && key.minute.length) {
        freeAt = Math.max(freeAt, key.minute[0] + 60_000);
      }
      if (key.dayCount >= key.rpdLimit) {
        const midnight = new Date(now);
        midnight.setUTCHours(24, 0, 0, 0);
        freeAt = Math.max(freeAt, midnight.getTime());
      }
      // In-flight saturation has no known free time; release() pumps.
      if (freeAt > now && (earliest === null || freeAt < earliest)) earliest = freeAt;
    }
    return earliest;
  }

  private grant(key: KeyState, userId: string): PoolLease {
    const now = this.now();
    this.prune(key, now);
    key.inFlight += 1;
    key.minute.push(now);
    key.dayCount += 1;
    this.userInFlight.set(userId, (this.userInFlight.get(userId) ?? 0) + 1);
    this.userLastGrantSeq.set(userId, ++this.seq);
    let released = false;
    return {
      provider: key.entry.id,
      displayName: key.entry.displayName,
      model: key.entry.model,
      baseUrl: key.entry.baseUrl,
      maskedKeyId: key.maskedKeyId,
      apiKey: key.apiKey,
      release: (outcome: LeaseOutcome = { kind: "ok" }) => {
        if (released) return;
        released = true;
        key.inFlight = Math.max(0, key.inFlight - 1);
        const remaining = (this.userInFlight.get(userId) ?? 1) - 1;
        if (remaining > 0) this.userInFlight.set(userId, remaining);
        else this.userInFlight.delete(userId);
        const at = this.now();
        if (outcome.kind === "ok") {
          key.cooldownUntil = 0;
          key.consecutiveFailures = 0;
          key.lastError = null;
        } else if (outcome.kind === "rate-limited") {
          key.cooldownUntil = Math.max(key.cooldownUntil, at + (outcome.retryAfterMs ?? this.defaultCooldownMs));
          key.lastError = "rate-limited";
        } else if (outcome.kind === "server-error") {
          key.consecutiveFailures += 1;
          key.cooldownUntil = Math.max(
            key.cooldownUntil,
            at + this.failureCooldownMs * Math.min(key.consecutiveFailures, 4),
          );
          key.lastError = "server-error";
        } else if (outcome.kind === "client-error") {
          key.lastError = "client-error";
        }
        this.pump();
      },
    };
  }

  /**
   * Fair ordering: aged waiters first in arrival order (no starvation),
   * otherwise the user granted least recently goes first (per-user
   * fairness), then arrival order.
   */
  private waiterOrder(a: Waiter, b: Waiter, now: number): number {
    const aAged = now - a.enqueuedAt >= this.fairAgingMs;
    const bAged = now - b.enqueuedAt >= this.fairAgingMs;
    if (aAged !== bAged) return aAged ? -1 : 1;
    if (aAged && bAged) return a.seq - b.seq;
    const aGrant = this.userLastGrantSeq.get(a.userId) ?? -1;
    const bGrant = this.userLastGrantSeq.get(b.userId) ?? -1;
    if (aGrant !== bGrant) return aGrant - bGrant;
    return a.seq - b.seq;
  }

  private pump() {
    for (;;) {
      if (!this.queue.length) break;
      const now = this.now();
      const ordered = [...this.queue].sort((a, b) => this.waiterOrder(a, b, now));
      let granted = false;
      for (const waiter of ordered) {
        const key = this.pick(waiter.request);
        if (!key) continue;
        this.queue.splice(this.queue.indexOf(waiter), 1);
        clearTimeout(waiter.timer);
        waiter.resolve(this.grant(key, waiter.userId));
        granted = true;
        break;
      }
      if (!granted) break;
    }
    this.scheduleWake();
  }

  private scheduleWake() {
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer);
      this.wakeTimer = null;
    }
    if (!this.queue.length) return;
    const now = this.now();
    let earliest: number | null = null;
    for (const waiter of this.queue) {
      const freeAt = this.earliestFreeAt(waiter.request);
      if (freeAt !== null && (earliest === null || freeAt < earliest)) earliest = freeAt;
    }
    if (earliest === null) return;
    const delay = Math.min(Math.max(earliest - now, 1), 60_000);
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = null;
      this.pump();
    }, delay);
    this.wakeTimer.unref?.();
  }

  /**
   * Acquire a lease on the least-loaded eligible key. When every key is
   * busy, cooling down, or at a window limit, the request joins the fair
   * queue instead of failing, up to the queue timeout.
   */
  acquire(request: AcquireRequest): Promise<PoolLease> {
    if (!this.configured) return Promise.reject(new PoolUnavailableError());
    if (!this.queue.length) {
      const key = this.pick(request);
      if (key) return Promise.resolve(this.grant(key, request.userId));
    }
    if (this.queue.length >= this.maxQueueLength) {
      return Promise.reject(new PoolQueueTimeoutError());
    }
    const timeoutMs = request.timeoutMs ?? this.queueTimeoutMs;
    return new Promise<PoolLease>((resolve, reject) => {
      const waiter: Waiter = {
        seq: ++this.seq,
        userId: request.userId,
        request,
        enqueuedAt: this.now(),
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.queue.indexOf(waiter);
          if (index >= 0) this.queue.splice(index, 1);
          reject(new PoolQueueTimeoutError());
          this.scheduleWake();
        }, timeoutMs),
      };
      waiter.timer.unref?.();
      this.queue.push(waiter);
      this.pump();
    });
  }

  private meter(event: Omit<MeteringEvent, "at" | "userRef"> & { userId: string }) {
    const { userId, ...rest } = event;
    const record: MeteringEvent = {
      at: new Date(this.now()).toISOString(),
      userRef: createHash("sha256").update(userId).digest("hex").slice(0, 12),
      ...rest,
    };
    this.meteringLog.push(record);
    if (this.meteringLog.length > 500) this.meteringLog.splice(0, this.meteringLog.length - 500);
    try {
      this.meteringSink(record);
    } catch {
      // Metering must never break dispatch.
    }
  }

  /**
   * Quota check, then dispatch with bounded retries: 429 cools the key
   * down (honouring Retry-After) and retries the next key; 5xx/network
   * failures cool the key down briefly and prefer another provider.
   * Other 4xx (retired model, no free tier, bad key) retry the next provider; non-HTTP dispatcher errors are not retried.
   */
  async execute<T>(
    request: ExecuteRequest,
    dispatcher: (lease: PoolLease) => Promise<{ value: T; tokens?: MeteringEvent["tokens"] }>,
  ): Promise<ExecuteResult<T>> {
    if (!this.configured) throw new PoolUnavailableError();
    if (this.quotaChecker) {
      const decision = await this.quotaChecker.check(request.userId);
      if (!decision.allowed) {
        this.meter({
          userId: request.userId, provider: null, model: null, maskedKeyId: null,
          latencyMs: 0, status: "quota-denied",
        });
        throw new PoolQuotaError(decision.reason, decision.retryAfterMs);
      }
    }
    const capable = this.keys.filter(
      (key) => (!request.capability || key.entry.capabilities.includes(request.capability))
        && (!request.onlyProviders || request.onlyProviders.has(key.entry.id)),
    );
    if (!capable.length) throw new PoolUnavailableError("No configured provider supports this capability.");
    const maxAttempts = Math.max(1, Math.min(request.maxAttempts ?? 3, capable.length));
    const tried = new Set<string>();
    const failedProviders = new Set<PoolProviderId>();
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let lease: PoolLease;
      try {
        lease = await this.acquire({
          userId: request.userId,
          capability: request.capability,
          onlyProviders: request.onlyProviders,
          excludeMaskedKeyIds: tried,
          avoidProviders: failedProviders,
          timeoutMs: request.queueTimeoutMs,
          ignoreCooldown: request.ignoreCooldown,
        });
      } catch (error) {
        if (error instanceof PoolQueueTimeoutError) {
          this.meter({
            userId: request.userId, provider: null, model: null, maskedKeyId: null,
            latencyMs: 0, status: "queue-timeout",
          });
          // A retry that cannot get another key surfaces the real failure.
          if (lastError) throw lastError;
        }
        throw error;
      }
      tried.add(lease.maskedKeyId);
      const started = this.now();
      try {
        const { value, tokens } = await dispatcher(lease);
        lease.release({ kind: "ok" });
        this.meter({
          userId: request.userId, provider: lease.provider, model: lease.model,
          maskedKeyId: lease.maskedKeyId, latencyMs: this.now() - started, status: "ok", tokens,
        });
        return { value, provider: lease.provider, model: lease.model, maskedKeyId: lease.maskedKeyId, attempts: attempt };
      } catch (error) {
        const latencyMs = this.now() - started;
        if (error instanceof PoolHttpError && error.status === 429) {
          lease.release({ kind: "rate-limited", retryAfterMs: error.retryAfterMs });
          this.meter({
            userId: request.userId, provider: lease.provider, model: lease.model,
            maskedKeyId: lease.maskedKeyId, latencyMs, status: "rate-limited", httpStatus: 429,
          });
          lastError = error;
          continue;
        }
        if (error instanceof PoolHttpError && (error.status === 0 || error.status >= 500)) {
          lease.release({ kind: "server-error" });
          failedProviders.add(lease.provider);
          this.meter({
            userId: request.userId, provider: lease.provider, model: lease.model,
            maskedKeyId: lease.maskedKeyId, latencyMs, status: "server-error", httpStatus: error.status,
          });
          lastError = error;
          continue;
        }
        if (error instanceof PoolHttpError) {
          // A 4xx is often provider/model/key specific (retired model,
          // no free tier, bad key), so fall through to the next
          // provider instead of failing the whole request.
          lease.release({ kind: "client-error" });
          failedProviders.add(lease.provider);
          this.meter({
            userId: request.userId, provider: lease.provider, model: lease.model,
            maskedKeyId: lease.maskedKeyId, latencyMs, status: "client-error", httpStatus: error.status,
          });
          lastError = error;
          continue;
        }
        lease.release({ kind: "aborted" });
        this.meter({
          userId: request.userId, provider: lease.provider, model: lease.model,
          maskedKeyId: lease.maskedKeyId, latencyMs, status: "error",
        });
        throw error;
      }
    }
    throw lastError ?? new PoolUnavailableError("All configured provider keys are unavailable.");
  }
}
