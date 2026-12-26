# Checks and examples

| Scope | Enforcement | Example that fails |
|---|---|---|
| Pure TypeScript domain | boundary/domain-isolation | Re-export a server file from a nested normalizer |
| Shared leaf | boundary/shared-isolation | Import an outer layer from shared |
| Renderer separation | boundary/renderer-isolation | Import Node filesystem in a component |
| Native domain | boundary/native-domain | Import Android or the data package in a production domain file |
| Network | no-raw-fetch and injected fake transports | Call fetch directly in a screen |
| Timers | no-timers | Start an interval in a route handler |
| Types and suppressions | no-any, no-double-cast, no-suppressions | Explicit TypeScript any, cast through unknown, Kotlin suppression annotation |
| Input and schema | contract and parser tests | Accept a decoded slash or an invalid owner |
| Offline unit tests | tests/offline.ts | Direct network request without an injected fake |
| Driver ownership | scripts/agent/session.test.mjs | Reuse wrong health or tampered process state |

The TypeScript checker resolves literal module edges and inspects syntax. It
is not a general proof against runtime-generated code. Kotlin checks cover
imports and suppression markers. Opt-in annotations and Kotlin Any are legal.
Unit tests use fake transports and isolated stores. The browser suite allows
only its owned loopback fixture or intercepted synthetic routes. The manual
live verb is the sole diagnostic for real Instagram data.
