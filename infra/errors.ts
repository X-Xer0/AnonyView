import type { FailureCode } from "../shared/types.js";

const messages = {
  not_found: "Instagram could not find this resource.",
  login_required: "Instagram requires login for this content.",
  denied: "This content is not publicly available.",
  owner_changed: "This profile changed. Open it again to check the current account.",
  rate_limited: "Instagram has paused requests. Try again later.",
  network: "The connection to Instagram was interrupted.",
  timeout: "The request timed out.",
  temporary: "Instagram is temporarily unavailable.",
  unsupported: "This response format is unavailable. Check for a viewer update.",
  bad_response: "Instagram returned incomplete or unexpected data.",
} satisfies Partial<Record<FailureCode, string>>;

export type UpstreamCode = keyof typeof messages;
export class UpstreamError extends Error {
  constructor(readonly code: UpstreamCode, readonly retryAfterMs: number | null = null) {
    super(messages[code]);
    this.name = "UpstreamError";
  }
}

export function isTransient(error: unknown): error is UpstreamError {
  return error instanceof UpstreamError && ["timeout", "temporary", "network", "rate_limited"].includes(error.code);
}

export function isDenied(error: unknown): error is UpstreamError {
  return error instanceof UpstreamError && ["not_found", "denied", "login_required", "owner_changed"].includes(error.code);
}

/** Never echo transport exceptions. Programming errors remain distinct from connection failures. */
export function transportError(error: unknown, signal: AbortSignal): never {
  if (signal.aborted) error = signal.reason;
  if (error instanceof Error && error.name === "TimeoutError") throw new UpstreamError("timeout");
  if (error instanceof Error && error.name === "AbortError") throw error;
  if (error instanceof TypeError || (error instanceof Error && error.name === "NetworkError")) throw new UpstreamError("network");
  throw error;
}
