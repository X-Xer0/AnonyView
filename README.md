<p align="center">
  <img src="scripts/launcher/anonyview.svg" width="96" alt="AnonyView logo">
</p>

<h1 align="center">AnonyView</h1>

<p align="center">A local viewer for public Instagram profiles, with no Instagram login.</p>

---

[Quick start](#quick-start) · [What it does](#what-it-does) · [Commands](#commands) · [Project layout](#project-layout)

---

AnonyView runs on your own machine and shows public Instagram profiles,
posts, reels, stories, and highlights without asking for an Instagram
account or password. It is for single-user local browsing: the server only
listens on `127.0.0.1`, private or login-only content stays unavailable, and
no credentials or session cookies are stored.

## Quick start

Requires Node 22 or newer and npm 10 or newer (see `package.json` and
`.nvmrc`). Install dependencies and start the API and the web interface:

```bash
make setup
make dev
```

Then open `http://127.0.0.1:5173` in your browser. The API runs on port
8787 and the Vite web interface on port 5173.

To run a built version instead, use `npm run build && npm start`, then open
`http://127.0.0.1:8787`. On Linux, `scripts/launcher/install.sh` installs a
desktop launcher entry; see that script for details.

## What it does

- [server](server): the local Hono API server (loopback only), in
  `server/index.ts`
- [ui](ui): the React web interface; it talks to the local `/api` only
- [shared](shared): types and the single input parser shared by server and UI
- [domain](domain): pure parsing and normalisation of Instagram page data
- [infra](infra): all Instagram network access, pacing, disk cache, and the
  CDN media proxy
- [scripts](scripts): helper scripts, including the Linux launcher installer
  in `scripts/launcher/install.sh`

See [docs/architecture.md](docs/architecture.md) for how the parts fit
together. A standalone Android app with the same idea lives in
[android](android/README.md).

Fetched pages are cached on disk in `.cache/`; treat that folder as local
data and do not share it. Only public profiles can be viewed, by design.

## Commands

| Command | What it does |
|---|---|
| `make verify` | typecheck, boundary check, tests, and build |
| `make verify-full` | `make verify` plus a driver smoke run |
| `make drive ARGS="smoke"` | run the driver against fixture data |
| `make audit` | dependency audit at high severity and above |
| `make clean` | remove build output and caches |

## Project layout

```
AnonyView/
├── server/       # local API server
├── ui/           # React web interface
├── shared/       # shared types and input parser
├── domain/       # Instagram page parsing (pure, no I/O)
├── infra/        # network access, cache, media proxy
├── android/      # standalone Android app
├── docs/         # architecture and project notes
└── scripts/      # launcher and helper scripts
```
