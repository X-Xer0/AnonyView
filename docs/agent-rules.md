# Rule ledger

| ID | Rule | Why | Enforcement | Scope | Added | Review |
|---|---|---|---|---|---|---|
| R-01 | Domain stays pure | Offline parser tests | `boundary/domain-isolation` | domain/ | 2026-12-09 | 2027-03 |
| R-02 | Server/UI share only `shared/` | Runtime boundary | `boundary/renderer-isolation` | repo | 2026-12-09 | 2027-03 |
| R-03 | No raw fetch outside infra clients (`ui/src/api.ts` excepted) | Rate discipline and single-flight | `no-raw-fetch` | product code | 2026-12-09 | 2027-03 |
| R-04 | No pacing timers outside scheduler; request timeouts only in infra clients (and `ui/src/api.ts`) | Races hidden by sleeps | `no-timers` | product code | 2026-12-09 | 2027-03 |
| R-05 | No suppressions | Failures must surface | `no-suppressions` | repo | 2026-12-09 | 2027-03 |
| R-06 | No explicit `any` | Typed swaps fail at compile time | `no-any` + tsc strict | product code | 2026-12-09 | 2027-03 |
| J-01 | Prefer logged-out page-data tier over GraphQL enumeration | One request per view is fastest and kindest to rate limits | judgment | infra/ | 2026-12-09 | 2027-03 |
| J-02 | Degrade honestly instead of spinning | Login-walled tabs must say so | judgment | ui/ + server/ | 2026-12-09 | 2027-03 |
