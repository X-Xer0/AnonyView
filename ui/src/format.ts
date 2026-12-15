const COUNT_UNITS = ["K", "M", "B", "T"];

export function formatCount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const sign = value < 0 ? "-" : "";
  const abs = Math.trunc(Math.abs(value));
  if (abs < 1000) return `${sign}${abs}`;
  let scaled = abs;
  let unit = -1;
  while (scaled >= 1000 && unit < COUNT_UNITS.length - 1) {
    scaled /= 1000;
    unit += 1;
  }
  // Rounding can push 999999 to "1000K"; promote once more in that case.
  if (scaled >= 999.95 && unit < COUNT_UNITS.length - 1) {
    scaled /= 1000;
    unit += 1;
  }
  return `${sign}${trimZeros(scaled)}${COUNT_UNITS[unit]}`;
}

function trimZeros(n: number): string {
  return n.toFixed(1).replace(/\.0$/, "");
}

export function formatDate(unixSeconds: number | null): string {
  if (unixSeconds === null || !Number.isFinite(unixSeconds) || unixSeconds <= 0) return "";
  const d = new Date(unixSeconds * 1000);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}
