<div align="center">

# Fiefdom

*Your medieval domain, tile by tile.*

A medieval tile-placement strategy game with a procedurally generated 3D world.

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=flat-square&logo=react)
![Three.js](https://img.shields.io/badge/Three.js-333333?style=flat-square&logo=threedotjs)
![Socket.IO](https://img.shields.io/badge/Socket.IO-333333?style=flat-square&logo=socketdotio)
![PWA](https://img.shields.io/badge/PWA-5A0FC8?style=flat-square)

**[Play Fiefdom](https://zayfert1999.github.io/fiefdom/)** · [Report a bug](https://github.com/Zayfert1999/fiefdom/issues/new) · [Roadmap & feedback](https://github.com/Zayfert1999/fiefdom/issues)

</div>

<!-- Add a real gameplay screenshot here when available. -->

## About

Fiefdom is an independent browser-based strategy game inspired by Carcassonne. Build a medieval landscape one tile at a time, connect roads, complete cities, claim territories and compete for points with friends.

Every match creates a different low-poly landscape, with procedural geometry and visual changes that reflect the progress of construction.

## Features

- **Procedural 3D world** — cities, roads and terrain generated from tile layouts.
- **Living landscape** — completed structures change their appearance, with animated construction feedback and ownership indicators.
- **Local multiplayer** — play with up to five players on one device, with automatic saves.
- **Online multiplayer** — public and private rooms, invitation codes and reconnection support.
- **Responsive interface** — designed for desktop and mobile browsers.
- **Installable web app** — PWA support and offline local play after initial setup.
- **Soundscape** — background music, ambient audio and sound effects.
- **Game tools** — camera controls, remaining tile overview and detailed final scoring.

## Gameplay

Players take turns drawing and placing tiles to expand the shared landscape. Place followers to claim features, complete roads, cities and monasteries, and earn points for your territories. The player with the highest score at the end of the match wins.

### Abbots expansion

Enable **Abbots and Gardens (Аббаты и сады)** under **Expansions (Дополнения)** when setting up a local or online match. Select the title to read the description. Your browser remembers the selection for new matches. In an online lobby the host can change the selection until the match starts.

Each player gains one abbot alongside their seven meeples. Select the highlighted spot on a garden to choose an abbot directly, or select the abbot in the action panel to place it on a monastery. Confirm placement with the action button. To recall an abbot early, select its highlighted figure on the board and confirm the displayed points. Gardens are shown on their base tiles in every match and score in their own category when the expansion is enabled.

Current local saves use format 3, and online play requires a client and server on protocol 4. Start a new match to play after updating from an older save format.

<!-- Optional gallery: add actual desktop gameplay, mobile gameplay and lobby screenshots. -->

## Technology

| Layer | Technologies |
| --- | --- |
| Client | React, TypeScript, Vite, Zustand |
| 3D rendering | Three.js, React Three Fiber, Drei |
| Audio | Howler.js |
| Server | Node.js, Express, Socket.IO |
| Tooling | pnpm workspaces, Turborepo, Vitest, Playwright |
| Infrastructure | GitHub Actions, GitHub Pages, Render |

## Getting started

Requirements: Node.js 24 LTS (or Node.js 22.13+ within the 22.x series) and pnpm 11.20.0.

```bash
npm install -g pnpm@11.20.0
git clone https://github.com/Zayfert1999/fiefdom.git
cd fiefdom
pnpm install
pnpm dev
```

The development client runs at `http://localhost:5173` and the server at `http://localhost:3001`.

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the client and server |
| `pnpm build` | Build all packages |
| `pnpm lint` | Run lint checks |
| `pnpm -r test` | Run package tests |
| `pnpm --filter @fiefdom/client test:e2e` | Run browser tests |
| `pnpm --filter @fiefdom/client test:ui --software` | Check application screens in Chromium with software rendering |
| `pnpm --filter @fiefdom/client test:visual` | Check the 3D board, camera, figures and Geometry Lab |

## Architecture

```text
packages/
├── client/    # Interface, procedural geometry, rendering and audio
├── server/    # Multiplayer rooms and authoritative game state
└── shared/    # Game rules, tile definitions and network protocol
```

The client and server share game rules and types. Online matches use server-authoritative game state, while seeded deck generation enables deterministic tile sequences.

See the [architecture documentation](docs/architecture.md) for the content registry and snapshot format, the [Geometry Lab guide](packages/client/src/devtools/sandbox/README.md) for garden settings, and the [Abbots plan](docs/abbots-plan.md) for the completed stages and verification results.

## Development & feedback

Fiefdom is under active development. Bug reports, gameplay feedback and feature suggestions are welcome through [GitHub Issues](https://github.com/Zayfert1999/fiefdom/issues). Please discuss substantial changes before submitting a pull request.

---

<div align="center">

**Fiefdom** — *your medieval domain, tile by tile.*

</div>
