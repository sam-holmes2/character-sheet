# Character Sheet

A local-first, RPG-inspired personal workbench for quests, skill mastery, daily check-ins, workouts, time-in-mode tracking, and a zoomable life timeline.

- **Live Steve demo:** [character-sheet.samuelsmanuals.com](https://character-sheet.samuelsmanuals.com/) (also `?demo=steve` locally)
- **Code license:** [MIT](LICENSE)
- **Visual assets license:** [CC BY 4.0](ASSETS-LICENSE.md)

## Use it

Character Sheet is free. It turns goals into quests, the things you are getting better at into skills that level up, and the patterns that trip you up into enemies. Start with one useful entry; everything else can stay empty.

1. **Look around.** Open the [live demo](https://character-sheet.samuelsmanuals.com/). Steve and his records are fictional. The welcome card offers a short tour, and any changes you make stay in your browser.
2. **Start your own sheet.** Choose **Start my own sheet** on the welcome card, or **Settings → Start a new blank sheet** later. Add a Main Quest or one Side Quest, then do a Check-in.
3. **Put it on your phone.** It works as an installable web app, with no app store needed. On Android in Chrome, open the demo address and choose **⋮ → Install app**. On iPhone in Safari, choose **Share → Add to Home Screen**.
4. **Keep a backup.** Your sheet lives only in this browser on this device. Clearing site data, or switching browser or phone, leaves it behind. Use **Settings → Export SheetV2 JSON** now and then, keep the file somewhere private, and restore it with **Import** if you need to.
5. **AI is optional.** The built-in triage works offline. To use a model, add your own Gemini or Anthropic key, or point it at a local Ollama or OpenAI-compatible endpoint in Settings. Nothing is sent anywhere until you do.

Undo covers recent edits. It is not a backup.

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
