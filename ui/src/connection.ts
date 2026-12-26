import { publicApi } from "../../shared/deployment";
export const hosted = import.meta.env.BASE_URL === "/AnonyView/";
export function apiUrl(path: string): string {
  if (!path.startsWith("/api/")) throw Error("Invalid API path");
  return hosted ? publicApi + path : path;
}
