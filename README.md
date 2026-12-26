<p align="center"><img src="ui/public/anonyview.svg" width="80" alt="AnonyView"></p>

# AnonyView

[Open the web viewer](https://x-xer0.github.io/AnonyView/) · [Android](android/README.md) · [Privacy and architecture](docs/architecture.md) · [Checks](docs/feature-map.yaml)

Enter a username or paste a public Instagram profile, post or reel link. AnonyView
never asks for an Instagram login. Posts, reels, highlights and stories are
available only when Instagram serves them to logged-out viewers. A visible
cover does not guarantee a playable item. Private content, tagging and social
actions remain unavailable. AnonyView is independent of Instagram.

## Web

Open the link above in a regular browser tab. GitHub Pages serves the interface.
The shared Railway API handles public lookups. The first request may take longer
after the free service sleeps. A login requirement or throttle can affect everyone
using that server. A login requirement ends the lookup. There is no sign-in step.

**Privacy**. The hosted viewer keeps up to eight recently opened public profiles
in this browser for 24 hours, removing expired entries on access. Use **Clear
history** or turn off **Save recent profiles on this device** to erase them.
Anyone sharing the same browser profile can see them. These controls are separate
from your browser's own browsing history and any browser sync. The web app
sends individual lookup requests to Railway. It never uploads the recent list.
The server briefly reuses public responses in memory. Hosts still process
network metadata such as IP addresses. See [data flow](docs/architecture.md).

## Run locally

Use Linux, Node 24 and npm 10 or newer. The supported Node lines are
22.12+, 24 and 26. For local development, run the following and open
[the development server](http://127.0.0.1:5173).

```sh
make setup
make dev
```

For a production-style local build, run `make build && npm start` and open
[the loopback server](http://127.0.0.1:8787). This separate local mode keeps
its own history and cache under `.cache/`. Stop with Ctrl+C. The old desktop
launcher, browser window and watchdog have been retired.

## Verification and deployment

| Command | Result |
|---|---|
| `make verify` | Type checks, source rules, offline tests, local and Pages builds, driver isolation |
| `node_modules/.bin/playwright-core install chromium` | Install browser once, or set `CHROMIUM_PATH` |
| `make verify-full` | Verification plus browser journeys with synthetic profiles and local media |
| `make artifacts` | List local run bundles |
| `make clean` | Remove build products and npm cache, preserving viewer data |
| `make audit` | Separate, online dependency advisory check |

The [workflow](.github/workflows/ci.yml) verifies pull requests. On main,
the Pages job publishes only `dist-pages/` after web checks. Railway runs
one instance of the Node API. With Railway CLI already linked to the intended
project, `scripts/deploy-api.sh` uploads only API build inputs to the
`anonyview` service. It does not deploy other services. The two public
origins are defined in [shared/deployment.ts](shared/deployment.ts).
Android builds and signing remain [separate](android/README.md).
