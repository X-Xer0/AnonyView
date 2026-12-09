# AGENT ENV BOOTSTRAP

**A stack-adaptive procedure that turns any repository into a high-trust
agentic coding environment — before the first feature, not after the first
disaster.**

Derived from Lauren Tan's *All Code Is Slop (Except Mine)* (AI Engineer).
Version 1.0.

---

## How to use this file

Drop it in the repository root and start the agent with:

> Read `AGENT_ENV_BOOTSTRAP.md` end to end, then execute it against this
> repository. Phase 0 is mandatory. Do not write prose rules before Phases 1–3
> pass. Finish by writing `.agent/BOOTSTRAP_REPORT.md` and showing me the
> scorecard.

This is an execution spec, not background reading. Every phase ends with a
gate. **A failed gate blocks the next phase.** If a gate cannot be passed in
this session, record the exact blocker and mark the environment `partial` —
never `done`.

This file is a one-time procedure, not the project's permanent rulebook. After
the report, keep it under `.agent/` for re-runs or delete it. The repository's
own `AGENTS.md` is the ongoing contract.

---

## 0. Contract for the executing agent

1. **Inspect before writing.** Read manifests, CI, existing agent config, and
   the five most recently changed source files. Never assume a stack.
2. **Additive by default.** Do not delete or rewrite user code, tests, or
   config to make a gate pass. If something must be removed, list it and ask.
3. **Prove every gate.** A check that has never failed is unproven. For each
   new blocking check: introduce the violation, watch it fail with the intended
   message, revert, watch it pass. Record both outputs.
4. **Prefer what exists.** Use the repo's package manager, task runner, test
   framework and CI. Add a tool only if it runs locally and in CI, is pinned,
   and replaces judgment rather than adding a dashboard.
5. **No fictional commands.** Every command you document must be executed in
   this session. Paste real output.
6. **Timebox.** 20 minutes per gate. On timeout, write the blocker and the
   exact next command, then move on — do not silently skip.
7. **Ask only when blocked.** Ask for destructive or irreversible changes,
   paid services, credentials, deploy-target changes, or genuine product
   ambiguity. Otherwise choose the reversible option, record it, proceed.
8. **Report in evidence, not adjectives.** "22 tests pass in 4.1 s", not
   "tests are solid".
9. **Keep bootstrap changes separate.** Commit each phase as its own change
   when the repo is under version control. Never mix environment work with
   product changes.

---

## 1. Definition of "optimized"

A bootstrapped repository has seven properties. Each one has a proof.

| # | Property | Proof the agent must produce |
|---|---|---|
| 1 | One-command loop | `setup && verify` passes from a fresh clone |
| 2 | Architecture is machine-enforced | A forbidden import fails with a root-cause message |
| 3 | Corrections become checks | Ledger maps each recent correction to a rule or test |
| 4 | Nuance is banned, not documented | Banned constructs fail outside their blessed module |
| 5 | The app is drivable without a human | An agent completes 3 critical flows via one CLI |
| 6 | Verification produces artifacts | Screenshot/video/trace/log bundle per run |
| 7 | Prose is small and scoped | ≤ 150-line `AGENTS.md`, every rule has an enforcement pointer |

### 1.1 Right-size the intervention

Do not install a software factory for a 200-line script. Scale to blast radius:

| Project shape | Required layers | Skip |
|---|---|---|
| Spike / script / notebook | `verify` command, formatter + linter, one smoke test, 20-line `AGENTS.md` | boundaries, driver CLI, formal methods |
| Internal tool / MVP | All of Phases 1–4, one E2E driver, CI on PR | automerge, nightly fuzzing |
| Production service | Full protocol, risk-based tests, artifacts, automerge contract | formal methods unless concurrency or money |
| Library / SDK | Full protocol plus API-surface snapshot and semver gate | UI driver unless it ships one |
| Safety-critical / regulated | Full protocol, formal specs, mutation testing, human review always | unattended automerge |

When in doubt, build the smallest layer that would have caught the last real
bug. Add the next layer when a real bug escapes.

---

## 2. The leverage order

Spend effort bottom-up. Prose is the smallest layer because it is the least
enforceable.

```
              ┌───────────────────────────┐
  smallest    │  PROSE                    │  rules · skills · AGENTS.md
              ├───────────────────────────┤
              │  VERIFICATION             │  runtime · property · formal
              ├───────────────────────────┤
  largest     │  DETERMINISTIC CODE       │  types · APIs · lint · boundaries
              └───────────────────────────┘
```

**Seven laws**

1. **The repository is the prompt.** Agents copy what is already there,
   including the weeds. One visible deprecated pattern becomes the next
   pattern. Keep the garden pristine.
2. **Every correction becomes a check.** Ask "can I make this impossible?" →
   "can a machine catch it?" → "can a test catch it?" → only then write prose.
3. **Enforce, don't document.** Markdown and comments go stale and give agents
   an escape hatch to justify the workaround.
4. **Ban nuance.** If a construct needs a PhD to use well, remove it from
   product code and expose one blessed alternative.
5. **Verification is the deliverable.** Review artifacts, not assurances. Most
   token spend belongs here.
6. **Foundations before factories.** Automating a sloppy loop produces slop
   faster and more expensively.
7. **Scope beats sincerity.** A narrow rule with a counterexample outlives a
   broad rule with good intentions.

---

## 3. Phase 0 — Recon (read-only)

**Deliverable:** `.agent/recon.md`
**Gate 0:** the file exists and contains the stack, three working commands (or
the intended stack for an empty repo), the risk map, the smell census, and a
blocker list.

### 3.1 Inventory

Detect and record:

- manifests and lockfiles (`package.json`, `pyproject.toml`, `Cargo.toml`,
  `go.mod`, `pom.xml`, `build.gradle`, `*.csproj`, `CMakeLists.txt`)
- package manager and version pin
- existing task runner (`make`, `just`, `task`, npm scripts)
- CI provider and required checks
- test frameworks, coverage config, fixtures
- type checker and lint config
- container/runtime/deploy target
- existing agent files: `AGENTS.md`, `CLAUDE.md`, `.cursor/rules`,
  `.github/copilot-instructions.md`, `.agent/`, skills
- docs that claim how to run the project (verify the claims)

### 3.2 Baseline

Run, in order, recording `command`, `exit code`, `duration`, and counts:

```bash
# adapt, do not copy blindly
<install --frozen>
<typecheck>
<lint>
<unit tests>
<integration tests>
<build>
<run + smoke>
```

The **first** failure is a Phase 1 work item. Do not fix product bugs yet.
If the repo is empty, record `baseline: n/a`, state the intended stack and its
constraints, and go straight to Phase 1.

### 3.3 Risk map

Classify paths by blast radius. This drives test depth and automerge
exclusions.

| Area | Paths | Blast radius | Existing coverage | Required gate |
|---|---|---|---|---|
| Auth / permissions | | critical | | contract + E2E |
| Money / billing | | critical | | property + E2E |
| Data deletion / migrations | | critical | | dry-run + backup test |
| PII / secrets | | high | | leak scan + review |
| External side effects | | high | | idempotency test |
| Concurrency / queues | | high | | model or stress test |
| Core domain logic | | medium | | unit + property |
| UI / presentation | | low | | smoke + snapshot |

### 3.4 Smell census

Count, do not fix. These are Phase 2 candidates.

- suppression comments (`eslint-disable`, `# type: ignore`, `#[allow]`,
  `//nolint`, `@SuppressWarnings`)
- `any` / `Any` / `interface{}` / `dynamic` in public APIs
- bare `except`, empty `catch`, ignored errors
- comments per KLOC; `TODO` / `FIXME` / `HACK` count
- files > 400 lines; functions > 50 lines
- import cycles; deep imports past public entrypoints
- skipped tests; retry markers; flaky annotations
- deprecated modules still imported
- wall-clock, randomness, network or filesystem calls inside pure logic

### 3.5 Consolidate agent config

There must be **one** source of truth. If several agent files exist, keep the
richest one, make the others one-line pointers, and list the merge in the
report. Never maintain two rule sets.

---

## 4. Phase 1 — The one-command loop

**Deliverable:** a task runner with the targets below, plus a fresh-clone
proof.
**Gate 1:** `setup && verify` passes from a clean copy; `dev` serves; a forced
failure prints cause and fix.

| Target | Contract |
|---|---|
| `setup` | installs pinned deps, seeds fixtures, no manual steps |
| `dev` | starts the app with hot reload and deterministic fixtures |
| `verify` | fast inner loop, < 60 s, what agents run before every commit |
| `verify:full` | everything CI runs, target < 10 min |
| `fix` | safe autofixes only; never hides a failure |
| `drive` | runtime driver CLI (Phase 3) |
| `artifacts` | prints the path to the latest artifact bundle |
| `clean` | removes generated state without touching source |

**Rules**

- Non-interactive. No prompts, pagers, spinners that hide errors, or watchers.
- Deterministic: pin `TZ`, locale, seeds, and dependency versions. Unit tests
  run offline by default; services come from containers or fixtures.
- Fail with `FAIL <check> · <file>:<line> · <cause> · <fix command>`.
- One entrypoint. Agents must not choose between `npm`, `pnpm`, `yarn`, and
  `make`.
- `verify` prints a one-screen summary: checks, pass/fail, durations, artifact
  path.
- If there is no task runner, add `just` (or Make). Commit it. Document it in
  one line.

**Fresh-clone proof:** copy the repo to a temp dir (no `node_modules`,
`.venv`, caches), run the two commands, paste the transcript into the report.

---

## 5. Phase 2 — Deterministic constraints

**Gate 2:** three deliberately introduced violations — a boundary break, a
suppression, and a banned construct — each fail with a root-cause message and
pass after the correct fix. Record the outputs.

### 5.1 Make illegal states unrepresentable

- Parse, don't validate: untrusted input becomes a typed object once, at the
  boundary.
- Brand IDs, units, currency, and paths (`UserId`, `Usd`, `Microns`), so a
  swap is a compile error.
- Private constructors plus smart constructors when an invariant matters.
- No `any` / `Any` / `interface{}` in public signatures.
- Exhaustive matching on closed unions; no default branch that swallows a new
  case.

### 5.2 Boundaries from directory structure

Top-level directories are the architecture. Make the allowed edges explicit
and forbid the rest:

- `domain/` must not import `infra/`, `ui/`, or framework code.
- `main/` (server or Electron main process) and `renderer/` (client) may share
  `shared/` only; imports across the runtime boundary are banned.
- Deep imports past a package's public entrypoint are banned.
- Cycles are banned.
- `legacy/` is quarantined: readable, never importable from new code.

Tooling by stack: `dependency-cruiser`, `eslint-plugin-boundaries`,
`import/no-restricted-paths`, Python `import-linter`, JVM `ArchUnit`, Go
`depguard`, Rust visibility (`pub(crate)`, `pub(in ...)`) plus `cargo-deny`.

Every boundary error must name the legal path, not just the illegal one:

```
[boundary/domain-isolation] domain/pricing.ts imports infra/db.ts.
Domain code must stay pure. Move the query to infra/repositories/pricing.ts
and pass the result in. See docs/architecture.md#domain.
```

### 5.3 Lint with root-cause messages

The stock ruleset is the floor, not the point. Add **local** rules for local
lessons. Candidates by symptom:

| Symptom | Deterministic fix |
|---|---|
| Agent imports internals across layers | boundary rule + public entrypoint |
| Agent reaches for timers to patch races | ban timers outside `scheduler/`; expose `afterFrame()` |
| Agent swallows errors | ban bare `except` / empty `catch`; require error type |
| Agent hardcodes config | single config module + env schema; ban `process.env` elsewhere |
| Agent uses wall clock or randomness in logic | inject `Clock` / `Rng`; ban direct calls in domain |
| Agent writes narration comments | comment-policy lint (see 5.5) |
| Agent mocks the unit under test | test lint: no mock of the module's own imports |
| Agent duplicates a helper | `no-restricted-imports` + shared module |
| Agent patches a symptom | error message must state the root cause and the blessed API |
| Agent adds `sleep` to a test | ban sleeps outside the backoff utility |

Message template:

```
[rule-id] <what is wrong>.
<why it matters, one line>.
<the exact replacement or command>.
See <doc anchor>.
```

Never ship a rule without the blessed alternative. A ban with no path forward
produces workarounds.

### 5.4 Ban nuance

Observe a construct being misused **twice**, then:

1. ban it in product code,
2. provide exactly one blessed wrapper,
3. allow the raw construct only inside the framework/core directory,
4. add the rule to the ledger with a counterexample.

Classic candidates: `useEffect` for data flow, imperative timers, global
mutable singletons, ORM lazy loading, dynamic `eval`, untyped JSON, ad-hoc date
math, I/O in constructors, boolean-flag parameters that change behavior.

### 5.5 Comments are not guardrails

Default: no comments in product code. Allowed forms only:

- `WHY: <non-obvious constraint a reader cannot infer>`
- `NOTE: <external bug or spec link>`
- `TODO(owner, YYYY-MM-DD): <issue link>`

Everything else fails lint, including comments that justify a workaround.
Rationale: comments go stale, are unenforceable, and become the agent's
justification layer. If the code needs a comment to be safe, the API is wrong.

### 5.6 No escape hatches

- Suppressions require a reason and an expiry:
  `// eslint-disable-next-line rule -- reason: #123 expires: 2026-06-01`.
- File-level and project-level disables are banned.
- CI fails on **new** suppressions; existing ones are baselined.
- A suppression that expires fails the build with the original rule message.
- The `fix` target never adds a suppression.

### 5.7 Ratchet, don't boil the ocean

On a legacy repo:

1. Freeze the three highest-risk flows with characterization tests.
2. Add new rules in **changed-lines-only** mode (`lint-staged`, `diff-cover`,
   `reviewdog`, `pronto`).
3. Baseline existing violations in a checked-in file.
4. Schedule cleanup as bounded chores; do not block feature work on a full
   rewrite.

### 5.8 Quarantine what agents must not copy

Deprecated code is an attractive nuisance. Mark it `@deprecated`, ban new
imports, move it under `legacy/` or `attic/`, and put a removal date in the
ledger. If it must stay, make it invisible to autocomplete where possible.

---

## 6. Phase 3 — Verification

**Gate 3:** an agent completes three critical flows using only the driver and
the feature map; artifacts exist; a seeded bug in a pure function is caught by
a property test.

### 6.1 Test portfolio by risk

| Layer | Use it for | Do not use it for |
|---|---|---|
| Types / schemas | shape, units, exhaustiveness | behavior |
| Unit | pure logic, edge cases | integration wiring |
| Property | parsers, math, state machines, round-trips | UI layout |
| Contract | API/DB/queue boundaries | internal refactors |
| Golden / approval | stable serializers, reports, generated code | volatile UI |
| Integration | real DB, queue, filesystem via containers | every PR if slow |
| E2E | 3–5 revenue-critical user flows | exhaustive permutations |
| Snapshot | stable presentational components | behavior or critical flows |
| Mutation | critical modules, quarterly | whole repo continuously |

### 6.2 Runtime driver CLI

One CLI the agent calls instead of improvising browser automation. Put it in
`scripts/agent/` (or `tool/agent/`) and test it like production code.

```
drive up                      # boot app + fixtures
drive reset                   # clean state
drive seed <fixture>          # deterministic data
drive do <action> [--args]    # user-level action
drive expect <assertion>      # exits nonzero on failure
drive shot <name>             # screenshot to artifact dir
drive record <flow>           # video/trace
drive logs [--since <id>]     # structured logs
drive perf <flow>             # timing/profile budget
drive state                   # JSON snapshot of app state
```

- JSON on stdout, human text on stderr, nonzero exit on failed expectation.
- Verbs map to user language, not implementation details.
- The driver is the only sanctioned way to touch the running app.
- Expose a debugger, not just a clicker: Chrome DevTools Protocol for web,
  `dlv` / `pdb` / `gdb` elsewhere, plus structured logs and network capture.
  The agent must be able to diagnose a failure, not only observe it.

Why: shared vocabulary, reproducible flows, far fewer tokens than re-deriving
selectors each session, and the driver itself is testable.

### 6.3 Feature map

A sitemap of user-visible capabilities. It removes "the thingy in the left
sidebar" from the conversation.

`docs/feature-map.yaml`:

```yaml
- id: checkout
  name: Checkout
  entry: /cart
  driver: drive do checkout --cart fixtures/cart.json
  asserts:
    - order created
    - confirmation visible
  artifacts: [checkout.png, checkout.webm]
```

Every feature the product claims must have an entry, a driver command, and an
assertion. Stale entries are deleted, not commented out.

### 6.4 Artifact contract

`.agent/artifacts/<run-id>/` (gitignored):

```
summary.md          # what ran, pass/fail, timings, residual risk
commands.log        # exact commands and exit codes
screenshots/
video/ or traces/
network.har         # if a web app
perf.json           # if budgets exist
```

`verify` writes the bundle and updates `latest` to point at the newest run.
The PR template links it. **Review reads the artifact, not the diff** for UI
and flow changes.

### 6.5 Property-based tests

Invariant catalogue — pick the ones that fit:

- round-trip: `decode(encode(x)) == x`
- idempotence: `f(f(x)) == f(x)`
- commutativity / associativity where claimed
- ordering and stability
- monotonicity (prices, totals, counters)
- no crash on arbitrary input (parsers, deserializers)
- referential integrity (no orphan rows, no dangling refs)
- state-machine reachability: no deadlock, no lost update, no invalid state

Tools: `fast-check` (JS/TS), Hypothesis (Python), `proptest` (Rust), `rapid`
(Go), `jqwik` (JVM), `libFuzzer`/AFL++ (native). Run 100 cases in `verify`,
10k+ nightly.

### 6.6 Formal verification decision table

Formal methods are another layer, not a silver bullet. Use only where blast
radius justifies the cost.

| Property | Tool | Example |
|---|---|---|
| Concurrent/distributed protocol | TLA+ model check | notifications across devices |
| Data structure / algorithm | Lean, Dafny, Coq | virtualization correctness |
| Rust unsafe / crypto / parser | Kani, Prusti, Miri, fuzzing | memory safety |
| UI state machine | XState model-based tests, Bombadil-style property testing | no unreachable or stuck state |
| Infra / policy | OPA/Rego, conftest | no public bucket, no wildcard IAM |
| Hardware / embedded | CBMC, SPIN | bounded model check |

Rules: one-day spike maximum; the spec must run in CI or it rots; encode the
property the product needs, not the implementation; record what is still
unproven.

### 6.7 Verification report

Every non-trivial change ends with:

```markdown
## Verified
- command: <exact> → <pass/fail, counts, duration>
- artifacts: <path>
## Not verified
- <flow, platform, load level, or edge case>
## Residual risk
- <one line, honest>
```

Never claim a component works without an executed command behind it.

---

## 7. Phase 4 — The prose layer (last, smallest)

**Gate 4:** every prose rule has an enforcement pointer or a `judgment` tag;
`AGENTS.md` ≤ 150 lines; no rule restates what the compiler already enforces.

### 7.1 `AGENTS.md` skeleton

```markdown
# <Project>

<3 lines: what it is, who uses it, what it must never claim.>

## Run
- setup: `<cmd>`
- dev: `<cmd>`
- verify: `<cmd>`   # must pass before any commit
- drive: `<cmd>`    # runtime verification

## Invariants (max 10)
1. <invariant> — enforced by `<rule/test path>`
2. <invariant> — enforced by `<rule/test path>`

## Map
- `<dir>/` — <responsibility; what may import it>
- `<dir>/` — <responsibility>

## Definition of done
- `verify` green
- artifact bundle at `.agent/artifacts/latest/`
- no new suppressions
- schema/API changes updated together with tests and docs

## Escalate
- destructive migration, auth/payment change, new paid service, deploy target
```

### 7.2 Rule ledger

`docs/agent-rules.md`, one row per rule:

| ID | Rule | Why | Enforcement | Scope | Added | Review |
|---|---|---|---|---|---|---|
| R-01 | No timers outside `scheduler/` | GC jank | `no-restricted-globals` | product code | 2026-11-18 | 2027-02 |
| R-02 | No cross-runtime imports | jank + crashes | dependency-cruiser | repo | 2026-11-18 | 2027-02 |
| J-01 | Prefer composition over inheritance | readability | judgment | domain | 2026-11-18 | 2027-02 |

Any rule without an enforcement pointer is `judgment`, capped at 10, and
reviewed on the date shown. If a rule conflicts with a check, **the check
wins**.

### 7.3 The correction protocol

When the agent (or a human) makes a mistake, climb these rungs in order and
stop at the first that works:

1. **Make it impossible** — change the type, constructor, or API.
2. **Remove the need** — change the architecture so the mistake has no use.
3. **Catch it statically** — lint rule, boundary rule, compiler flag.
4. **Catch it dynamically** — test, property, contract, artifact check.
5. **Write prose** — narrow scope, counterexample, enforcement owner, expiry.

Most corrections should stop at rung 1–3. A prose-only correction is a debt
entry, not a solution.

### 7.4 Over-rotation guard

Agents treat one correction as a universal law. Prevent it:

- every prose rule states **scope** and **non-goals**
- every rule includes a counterexample of when it does **not** apply
- rules expire or get reviewed; stale rules are deleted, not accumulated
- a local preference is not promoted to a repo-wide rule without a second
  occurrence

### 7.5 Skill format

Skills are procedures, not essays. Each lives in `.agent/skills/<name>/`:

```markdown
# <Skill>
## Trigger
<when to use; when not to>
## Inputs
<files, env, fixtures>
## Procedure
1. `<exact command>`
2. `<exact command>`
## Decisions
| If | Then |
## Exit criteria
- <observable condition>
- artifact: `<path>`
```

Put reusable scripts next to `SKILL.md`. A skill with no runnable command is
documentation, not a skill.

### 7.6 Rule budget

- `AGENTS.md` ≤ 150 lines.
- Judgment rules ≤ 10.
- New prose rules ≤ 2 per week; each needs a ledger row.
- Delete a rule when its check lands. The check is the source of truth.
- No rule that repeats a compiler, formatter, or linter message.

---

## 8. Phase 5 — The outer loop

**Only after Gates 1–4 pass.** Automating a sloppy inner loop multiplies slop.

**Gate 5:** a small agent PR flows end-to-end unattended; a migration/auth PR
is correctly blocked.

### 8.1 CI

- Required checks: `verify:fast` on PR, `verify:full` on merge queue and
  nightly.
- No retry-to-green. A flaky test is quarantined with an owner and a date, or
  deleted.
- Cache dependencies, not test results.
- Upload the artifact bundle on failure and on UI changes.

### 8.2 Automerge contract

A PR may merge unattended only if **all** hold:

| Condition | Threshold |
|---|---|
| All required checks | green, no retries |
| Changed paths | outside the risk map's critical set |
| Diff size | ≤ 400 changed lines |
| New suppressions | zero |
| Tests | changed behavior covered by a test or golden/contract fixture |
| Schema/migration | none, or flagged `human-required` |
| Artifact | attached for any UI/flow change |
| Revert path | a clean revert commit can be generated automatically |

Anything else goes to human review — of the artifact, not the diff.

### 8.3 Nightly

- property tests at 10k+ cases
- mutation testing on critical modules (Stryker, mutmut, cargo-mutants, PIT)
- dependency and license audit
- performance budget against the last release
- fuzz the release build like a user; file issues with repro artifacts

### 8.4 Metrics

Track outcomes, not activity:

| Metric | Target |
|---|---|
| Revert rate | < 1% of merged PRs |
| Escaped defects | falling quarter over quarter |
| Flake rate | < 1% of runs |
| Time to green | < 15 min |
| Verification share of tokens | > 50% |
| New suppressions | 0 per week |
| Human review time per PR | falling while revert rate holds |

Do not quote a metric that was not produced by a command or a query. Record
the query next to the number.

---

## 9. Phase 6 — Report and handoff

Write `.agent/BOOTSTRAP_REPORT.md`:

```markdown
# Bootstrap report — <repo> — <date> — status: complete | partial

## Stack
<language, framework, package manager, runtime, deploy target>

## Commands
| Target | Command | Duration | Result |

## Gates
| Gate | Status | Evidence |
| 0 Recon | pass | .agent/recon.md |
| 1 Loop | pass | transcript in appendix |
| 2 Constraints | pass | rule ids + failing/passing outputs |
| 3 Verification | pass | artifact path + flow ids |
| 4 Prose | pass | AGENTS.md line count + ledger |
| 5 Outer loop | partial | reason |

## Enforced vs judgment
<counts; list judgment rules>

## Open risks
<ranked, with owner and next check>

## Next three highest-leverage checks
1. ...
2. ...
3. ...
```

**Hard stops — never report `complete` if:**

- `setup && verify` was not run from a fresh copy
- a gate was not demonstrated to fail on a real violation
- a documented command was not executed
- the build depends on an uncommitted local state or a global install
- a test was skipped or retried to make the gate pass

---

## 10. Stack playbooks

Use the repo's existing tools first; this table is a fallback.

| Stack | Types | Lint / boundaries | Tests | Driver | Property / formal |
|---|---|---|---|---|---|
| TS/JS web | `tsc --strict`, `noUncheckedIndexedAccess` | ESLint/Biome, dependency-cruiser, boundaries | Vitest, Playwright | Playwright/CDP CLI | fast-check, XState model tests |
| Node service | `tsc --strict`, zod at edges | ESLint, `import/no-restricted-paths` | Vitest, supertest, Testcontainers | HTTP CLI | fast-check |
| Python service | pyright strict, pydantic | ruff (ANN, B, S, TID), import-linter | pytest | httpx CLI | Hypothesis, stateful |
| Python data/ML | pydantic/pandera schemas | ruff, deterministic seeds | pytest + golden data + metric gates | predict CLI | Hypothesis, ONNX parity |
| Rust | `-D warnings`, newtypes | clippy, cargo-deny, module privacy | cargo test, insta | CLI | proptest, Kani, Miri, cargo-fuzz |
| Go | interfaces at edges, no `any` | go vet, staticcheck, depguard | go test, Testcontainers | CLI | rapid, go-fuzz |
| JVM/Kotlin | sealed types, nullability | ErrorProne/Detekt, ArchUnit | JUnit, Testcontainers | CLI | jqwik |
| C/C++ | strong typedefs | clang-tidy, `-Werror`, sanitizers, IWYU | CTest | CLI | libFuzzer, CBMC |
| Mobile | platform types | SwiftLint/ktlint, module boundaries | XCTest/Espresso, snapshot | Maestro/Detox | state-machine tests |
| Library/SDK | public API types | API extractor, semver check | contract + example tests | example runner | property tests |
| Infra/IaC | schema validation | tflint, checkov, conftest | plan diff + smoke deploy | deploy CLI | OPA, TLA+ for orchestration |
| Docs/content | front-matter schema | Vale, link check | build | preview CLI | link/asset integrity |

---

## 11. Refuse list

Do not do these, even if asked to "just make it pass":

- add a paragraph to `AGENTS.md` when a lint rule would do
- add a global disable or blanket suppression
- write "be careful" rules with no check
- keep a flaky test and retry it to green
- assert on mocks instead of behavior
- cover a critical flow with snapshots only
- leave a comment justifying a workaround
- build the factory before the inner loop is clean
- copy a rule from another repo without a failing example
- install a tool that cannot run in CI or is not pinned
- claim done without executed evidence
- fix all legacy debt before adding the ratchet

---

## 12. Templates

### A. Root-cause lint message

```
[no-timers] setTimeout is banned outside scheduler/.
Timers patch races and create GC jank; use scheduler.afterFrame().
Replace `setTimeout(fn, 0)` with `scheduler.afterFrame(fn)`.
See docs/architecture.md#scheduling.
```

### B. Suppression

```
// eslint-disable-next-line no-restricted-imports -- reason: #412 expires: 2026-06-01
```

### C. Feature map entry

```yaml
- id: invite-member
  name: Invite a member
  entry: /settings/members
  driver: drive do invite --email fixtures/invitee.json
  asserts: [invite pending, email queued]
  artifacts: [invite.png]
```

### D. Rule ledger row

```
| R-03 | No wall-clock in domain | testability, DST bugs | `no-restricted-syntax` | domain/ | 2026-11-18 | 2027-02 |
```

### E. Verification report

```markdown
## Verified
- `npm run verify` → 214 pass, 0 fail, 41 s
- `drive record checkout` → .agent/artifacts/2026-11-18T10-22/
## Not verified
- Safari; load at 10× expected peak
## Residual risk
- Retry path untested against a 30 s upstream timeout
```

---

## Appendix A — Where each rule comes from

| Talk observation | Mechanism in this file |
|---|---|
| 11,000 PRs, 0.5% revert rate | §8.4 metrics; velocity is an outcome, not a goal |
| Dune: an opinionated framework with constraints | §5.4 ban nuance; one blessed path |
| `useEffect` banned in product code | §5.4 |
| `electron-main` / `electron-renderer` import ban | §5.2 boundaries from directories |
| 99% of comments banned | §5.5 |
| Timers banned after agents justified them in comments | §5.3, §5.5, §5.8 |
| Agents over-rotate on one correction | §7.4 over-rotation guard |
| Feature map for shared vocabulary | §6.3 |
| Custom CLIs to cut tokens and stay testable | §6.2 |
| TLA+ for cross-device notifications | §6.6 |
| Lean for the virtualization library | §6.6 |
| Bombadil for property-based UI testing | §6.5, §6.6 |
| 70% of tokens spent on verification | §8.4 verification share |
| Review artifacts, not diffs | §6.4, §8.2 |
| Foundations before software factories | §8 preamble, Law 6 |
| Release-time fuzzing that opens fix PRs | §8.3 |

## Appendix B — Greenfield vs legacy

**Greenfield.** Scaffold the loop and boundaries before the first feature.
Write the feature map for the MVP's three flows, then build one vertical
slice: schema → domain → API → UI → E2E. Do not write prose rules until the
first real correction; the scaffold is the rule.

**Legacy.** Characterize the three highest-risk flows before touching
anything. Add changed-lines-only gates and a baseline. Quarantine deprecated
modules. Pay down debt in bounded chores. Never make a feature PR carry a
repo-wide cleanup.

**Both.** The order never changes: loop → deterministic constraints →
verification → prose → automation. Skipping ahead is how you get a factory
that produces slop at scale.
