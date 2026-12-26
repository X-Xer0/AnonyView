import type { ApiError } from "../errors";
import { formatTime } from "../format";
import { hosted } from "../connection";

export function ConnectionHelp() {
  return (
    <div className="connection-help">
      <strong>The public viewer is offline</strong>
      <p>
        The service may be restarting. Try again shortly or run the viewer locally.
      </p>
      <a href="https://github.com/X-Xer0/AnonyView#web" target="_blank" rel="noreferrer">Local setup instructions</a>
    </div>
  );
}

export function Failure({ error, retry, help = false }: { error: ApiError; retry: () => void; help?: boolean }) {
  return (
    <div className="failure">
      <p role="alert">{error.message}{error.retryAt && ` Try again after ${formatTime(error.retryAt)}.`}</p>
      {help && hosted && error.code === "network" && <ConnectionHelp />}
      {error.retryable && <button type="button" className="btn-secondary btn-retry" onClick={retry}>Try again</button>}
    </div>
  );
}
