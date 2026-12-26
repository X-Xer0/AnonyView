const reasons: Readonly<Record<string, string>> = {
  aborted: "Request cancelled.",
  timeout: "The request took too long. Check your connection and try again.",
  network: "Couldn’t reach AnonyView. Check your connection and try again.",
  temporary: "Instagram is temporarily unavailable.",
  rate_limited: "Instagram has asked the viewer to wait.",
  login_required: "Instagram requires sign-in for this content. AnonyView can only show public content.",
  not_found: "This content was removed or couldn’t be found.",
  denied: "This content isn’t available to public viewers.",
  owner_changed: "The profile changed. Open the profile again to check its public content.",
  unsupported: "This format isn’t supported in the public viewer.",
  bad_response: "The response was incomplete or couldn’t be verified.",
  invalid_cursor: "The next page couldn’t be verified. Refresh the profile to start again.",
};

export class ApiError extends Error {
  readonly retryable: boolean;
  readonly denied: boolean;

  constructor(readonly code: string, readonly retryAt: number | null = null) {
    super(Object.hasOwn(reasons, code) ? reasons[code] : "This content is unavailable.");
    this.name = "ApiError";
    this.retryable = ["network", "timeout", "temporary", "rate_limited"].includes(code);
    this.denied = ["login_required", "not_found", "denied", "owner_changed"].includes(code);
  }
}

export function asApiError(value: unknown): ApiError {
  return value instanceof ApiError ? value : new ApiError("bad_response");
}
