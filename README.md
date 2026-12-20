# Character Sheet

A local-first, RPG-inspired personal workbench for quests, skill mastery, daily check-ins, workouts, time-in-mode tracking, and a zoomable life timeline.

- **Live Steve demo:** [character-sheet.samuelsmanuals.com](https://character-sheet.samuelsmanuals.com/) (also `?demo=steve` locally)
- **Code license:** [MIT](LICENSE)
- **Visual assets license:** [CC BY 4.0](ASSETS-LICENSE.md)

## Features

- **Daily Workbench:** Main quest, prioritised side quests and recurring habits, skill class cards with mastery belts, enemy debuffs, and values/needs inventory.
- **Check-ins & Modes:** 4- or 8-measure wellbeing check-ins with trend history, focus/activity mode tracking (`Work`, `Tinkering`, `Write`, `Move`, `Rest`, `Sleep`, and more), and out-of-hours work nudges.
- **Workout & Training:** Pull/push routines parsed from quest steps, session logging, personal bests, and rest timers.
- **Story & Timeline:** Zoomable life periods and timeline events paired with journal entries and check-in sentiment.
- **Triage & Chat:** Offline deterministic natural-language sheet triage out of the box, plus optional bring-your-own-key Gemini, Anthropic, or local Ollama/OpenAI-compatible LLM endpoints.

## Local-First Architecture & Privacy

- **Client-owned state:** Your sheet lives in browser IndexedDB (`src/adapters/storage.ts`) with JSON import/export and optional Google Drive AppData sync (`src/adapters/drive.ts`) using your own OAuth client ID.
- **Egress boundary (`src/domain/egress.ts`):** Raw captures (`rawLog`), local mode transitions (`modeLog`), and calendar pulls (`calendarEvents`) stay on-device and are stripped from sync payloads and non-loopback endpoints.
- **Static egress gate (`scripts/check-egress-dist.ts`):** `npm run build:web` builds `dist/` and fails closed if any non-allowlisted asset, source map, local filesystem path, or local-data canary appears in the bundle.
- **Security headers (`public/_headers`):** Ships with a strict CSP (`frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`), `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
- **Optional local plugin:** In `vite dev`, private local bridges can be loaded via `CS_PLUGIN`; public builds and clean clones fall back to `DEFAULT_CAPABILITIES` with zero machine-specific dependencies.

## Quick Start

```bash
npm ci
npm run dev
```

To boot directly into the fictional **Steve** showcase sheet:

```bash
VITE_DEFAULT_SHEET=steve npm run dev
```

## Verification

```bash
npm run typecheck
npm test
VITE_DEFAULT_SHEET=steve npm run build:web
```

## Testing

Run `npm run verify` (`--quick` default, `--full`, `--filter <pat>`, `--proof`, `--dev`, `--json`) to verify the built `dist/` bundle end-to-end in Playwright with security headers, egress firewall, layout, and accessibility gates.

## Android Build

The mobile app is packaged with Capacitor (`android/`, `capacitor.config.ts`). Signed release APKs are built from tagged `v*` releases via `.github/workflows/release-android.yml` and can be tracked with Obtainium.

```bash
npm run build:android
```
