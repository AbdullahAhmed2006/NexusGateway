import {
  PoolHttpError,
  PoolQuotaError,
  PoolQueueTimeoutError,
  PoolUnavailableError,
} from "./provider-pool.ts";
import { ProviderFailure } from "./provider-recovery.ts";
import type { Intent } from "../types";

export const consentNotice =
  "External models are off for your account, so Gemini cannot answer yet. "
  + "Enable external providers in Privacy (Provider preferences), then send the prompt again.";

export type PoolStepFailure = {
  summary: string;
  detail: string;
  status: "blocked" | "failed";
};

/**
 * Map every pool-step failure to an honest, actionable notice.
 *
 * Before this existed, producePoolStep only handled quota / queue /
 * HTTP / ProviderFailure and rethrew everything else — notably
 * PoolUnavailableError and plain errors from the consent re-check
 * (database) or response-body reads — into runStep's generic catch,
 * so the user saw "This step could not be completed" with no cause
 * even for known, fixable states like consent being off after the
 * masked-key ID change rotated the consent fingerprint.
 *
 * Unknown errors keep their class name in the trace detail (never the
 * message, which could carry host or provider internals) so the next
 * failure is diagnosable from the routing trace alone.
 */
export function describePoolStepError(error: unknown, intent: Intent): PoolStepFailure {
  if (error instanceof PoolQuotaError) {
    return { summary: error.reason, detail: "Per-user provider quota reached", status: "blocked" };
  }
  if (error instanceof PoolQueueTimeoutError) {
    return {
      summary: "All configured model providers are busy and the queue wait timed out. Edit the prompt to start a new model request.",
      detail: "All configured model providers are busy",
      status: "failed",
    };
  }
  if (error instanceof PoolUnavailableError) {
    return {
      summary: "No configured model provider can run this step right now. "
        + "Check that external providers are enabled in Privacy (Provider preferences), then send the prompt again.",
      detail: error.message,
      status: "blocked",
    };
  }
  if (error instanceof PoolHttpError) {
    // Gemini image generation has no free-tier quota (limit 0) on
    // many projects: a 429 there is not a transient rate limit and
    // retrying other keys of the same project will not help.
    if (intent === "media" && (error.status === 429 || error.status === 403)) {
      const detail = "Gemini image generation quota unavailable for this API key/project "
        + "(free tier commonly has image limit 0; billing/paid tier required)";
      return {
        summary: detail + ". Chat, code and search still work; enable billing on the Gemini "
          + "API project or try again after quota resets.",
        detail,
        status: "failed",
      };
    }
    if (intent === "search" && error.status === 404) {
      const detail = "Gemini Google Search grounding unavailable for this API key/project (HTTP 404)";
      return { summary: detail + ".", detail, status: "failed" };
    }
    const detail = error.status === 429
      ? "Configured model providers are rate limited"
      : `Configured model providers became unavailable (last HTTP ${error.status || "network"})`;
    return {
      summary: detail + ". Edit the prompt to start a new model request.",
      detail: error.providerDetail ? `${detail}: ${error.providerDetail}` : detail,
      status: "failed",
    };
  }
  if (error instanceof ProviderFailure) {
    if (error.category === "consent") {
      return { summary: consentNotice, detail: "External model permission was withdrawn", status: "blocked" };
    }
    const details: Record<ProviderFailure["category"], string> = {
      "timed-out": "Model time limit reached",
      format: intent === "media"
        ? "Gemini did not return a usable image (the image model may be unavailable or out of quota)"
        : "Model output could not be validated",
      consent: "External model permission was withdrawn",
      unavailable: "Selected model service became unavailable",
    };
    const detail = details[error.category];
    return {
      summary: detail + ". Edit the prompt to start a new model request.",
      detail,
      status: "failed",
    };
  }
  const name = error instanceof Error && error.name ? error.name : "UnknownError";
  return {
    summary: `The model step failed unexpectedly (${name}). Edit the prompt to try again; `
      + "if it keeps happening, check Privacy (Provider preferences) and try once more.",
    detail: `Unexpected ${name} during ${intent} step`,
    status: "failed",
  };
}
