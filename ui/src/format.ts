const COUNT_UNITS = ["K", "M", "B"];

export function formatCount(value: number | null): string {
  if (value === null) return "—";
  if (value < 1000) return String(value);
  const u = value < 1000000 ? 0 : value < 1000000000 ? 1 : 2;
  return `${trimZeros(value / 1000 ** (u + 1))}${COUNT_UNITS[u]}`;
}

function trimZeros(n: number): string {
  return n.toFixed(1).replace(/\.0$/, "");
}

export function formatDate(unixSeconds: number | null): string {
  if (unixSeconds === null) return "";
  const d = new Date(unixSeconds * 1000);
  return d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}
