/** The same grammar is used by the API, Vite and the built fixture driver. */
export function parsePort(raw: string | undefined, fallback = 8787): number {
  if (raw === undefined) return fallback;
  if (!/^[1-9]\d{0,4}$/.test(raw) || Number(raw) > 65535) {
    throw new Error("Invalid PORT. Use a decimal integer from 1 through 65535.");
  }
  return Number(raw);
}
export function flag(raw: string | undefined): boolean {
  if (raw === undefined || raw === "0") return false;
  if (raw === "1") return true;
  throw new Error("Invalid configuration flag. Expected 0 or 1.");
}
