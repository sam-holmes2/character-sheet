# Story acceptance checks

Source: CS-spec `Story & Stats`, `CS-2`, `CS-8`, `CS-34`, `CS-49`; `docs/story-data-contract.md`.
Run against `http://127.0.0.1:5173/` with the local sheet. Each line: do this -> see this.

## Entry
- [ ] S1 Click the `Story` section tab -> Story opens with a `Timeline | Journal | Activity` subnav, Timeline selected.

## Timeline (Story & Stats, CS-2, CS-49)
- [ ] T1 Look at the Timeline -> lanes of event dots and period bars from real entries, plus a `Now` line.
- [ ] T2 Click each zoom preset (Week, Month, 6 months, Year, 5 years, Life) -> the axis rescales each time; at least 3 levels show real entries.
- [ ] T3 Drag or wheel on the Timeline -> it pans/zooms smoothly, no jitter (CS-6 <=200 ms INP).
- [ ] T4 Hover an event -> toolbar shows its date and relative age (e.g. `3 months ago`).
- [ ] T5 Check dot colours -> exactly 4 categories (air, work, foundation, pursuits), each its own colour; no Combat Log items.
- [ ] T6 Look for excluded items -> no non-attended gigs (e.g. Arms Length) and no admin events.
- [ ] T7 Find a multi-month period -> drawn as a genuine span bar, not a dot.
- [ ] T8 Edit an event, reload -> the edit persists (CS-49).

## Journal (Story & Stats, CS-8)
- [ ] J1 Open Journal -> Reading rail: entries with dates and relative age on the left, originals readable immediately (no collapsibles).
- [ ] J2 Look at the side index -> month/year index with counts, a `Month in context` card, `Jump to` date + `Go`, and `Now`.
- [ ] J3 Pick a date in `Jump to`, press Go -> rail scrolls to that month; `Now` returns to the top.
- [ ] J4 Open a past month or year -> a neutral-narrative period summary (`reflection`, `chapter: month:YYYY-MM` / `year:YYYY`) shows above its entries.
- [ ] J5 Check recent coverage -> the last few weeks have entries (CS-2 "recent Journal coverage").
- [ ] J6 On a date with history -> `X years ago today` strip; a `Revisit` card with Jump and Randomise.
- [ ] J7 Chapters -> multi-month/year phases appear as chapters, not single days.

## Activity (Story & Stats)
- [ ] A1 Open Activity -> newest-first, date-grouped cross-domain saved updates plus an achievement chart.

## Living daily summary (CS-34)
- [ ] D1 Story shows today's summary drafted from chats and CS activity, split into Events (objective) and Felt (subjective).
- [ ] D2 Edit today's summary, reload -> edit survives.
- [ ] D3 After midnight -> yesterday's summary lands in the Timeline; weekly/monthly/yearly rollups appear.
- [ ] D4 Accidental client/work-repo data leakage excluded everywhere (personal reflections mentioning work are allowed).

## Data contract
- [ ] C1 Re-run the importer -> no duplicate entries (ids `imp:<source>:<key>` upsert).
