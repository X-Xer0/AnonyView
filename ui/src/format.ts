export function formatCount(value: number | null): string {
  if (value === null) return "—";
  if (value < 1000) return String(value);
  if (value < 1000000) return `${trimZeros(value / 1000)}K`;
  if (value < 1000000000) return `${trimZeros(value / 1000000)}M`;
  return `${trimZeros(value / 1000000000)}B`;
}

function trimZeros(n: number): string {
  return n.toFixed(1).replace(/\.0$/, "");
}

export function formatDate(unixSeconds: number | null): string {
  if (unixSeconds === null) return "";
  const d = new Date(unixSeconds * 1000);
  return d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}
