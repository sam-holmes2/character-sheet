# Story data contract

Owner: Story importer (`scripts/story-import.ts`). UI reads it, never writes it.

## Shape
The app's existing `StoryData` in `src/domain/types.ts` is the contract. No new schema.
- `journal: JournalEntry[]` `{id, date (YYYY-MM-DD), text, kind: experience|combat-log|reflection, chapter?}`
- `timelineEvents: TimelineEvent[]` `{id, date, endDate?, title, category, lane?, description?, importance?}`
- `lifePeriods: LifePeriod[]` `{id, name, startDate, endDate?, category, lane?, description?, importance?}`
- Lanes: `LIFE_LANES` in `src/domain/lifeTimeline.ts`. Importance 4+ = key.

## Period summaries
Week / month / year summaries are `JournalEntry` with `kind: 'reflection'`, `chapter` = `week:YYYY-Www` | `month:YYYY-MM` | `year:YYYY`, `date` = first day of the period.

## Ids (idempotent)
`imp-<source>-<stable-key>` (replay ids allow only letters, digits, `-`, `_`), e.g. `imp-journal-2026-03-14`. Life periods and events keep their v1 `lp-`/`le-` ids. Re-running the importer upserts, never duplicates.

## Delivery
The user's sheet lives in the browser, so the importer writes one replay batch to `local-data/replays.json` (`rp_<date>-story-import`) using `upsertJournalEntry`, `upsertTimelineEvent`, `upsertLifePeriod` ops. Also writes `local-data/story-import.json` (the full `StoryData`) for tests and the UI to preview.

## Privacy
Personal lane only. Personal reflections mentioning work are kept; accidental client/work-repo data leakage (work-lane paths, vault/repo identifiers, work emails) never enters Story. Nothing under `local-data/` goes in git.
