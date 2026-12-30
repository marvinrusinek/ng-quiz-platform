# Verdict cue: no replay for a restored or revisited answer (fixed locally 2026-12-29)

**Status: fixed locally, uncommitted, awaiting the owner's manual check.** Found 2026-12-26; the cue-ownership fix for late verdicts (2026-12-27) is unchanged.

## Defect

After a page refresh, every RESTORED answered question sounded its correct / incorrect cue again: on the refresh itself, and on each restored question visited afterwards (Previous / dot jump).

## Cause

All cues go through one path: `SelectedOptionService.setUiSelectedTextsForQuestion` -> `submitToVerdictService` -> verdict arrives -> `playAuthorizedSelectionSounds` -> `SoundPlayerService.playAuthorizedVerdict`. Two publishers feed it:

1. the click path (`OptionInteractionService.submitSelectionForVerdict`): a selection the player just made;
2. the change-detection sync (`SharedOptionComponent.syncUiSelectedTexts`): republishes the current selection every cycle. After a refresh that is the RESTORED answer, with no earlier entry for the question, so it was submitted as if new.

The only guard against a repeat was `SoundService.soundedKeys`, which is in memory, so a reload emptied it.

## Sound call paths (complete)

- `SoundPlayerService.playAuthorizedVerdict` (the only caller: `SelectedOptionService.playAuthorizedSelectionSounds`), which plays through `SoundService.playAuthorizedVerdict`.
- `SoundPlayerService.play('correct')` from `qqc-timer-effect.stopTimerIfAllCorrectSelected` (the legacy click-time cue, see below).
- `SoundService.playOnceForOption` has no callers.

## Fix

- `setUiSelectedTextsForQuestion(index, texts, origin: 'user' | 'sync' = 'sync')`. Only the click path passes `'user'`; Retry is audible too. A publisher that does not say where it comes from is silent.
- A `'sync'` submission still requests its verdict (painting needs it), but when the verdict arrives its keys are recorded with `SoundPlayerService.markVerdictHeard(key)` and nothing sounds. Because the keys are recorded, a later LIVE pick on a restored half-answered multi-answer question sounds only the new pick.
- `SoundPlayerService` keeps the heard set (cleared by a reset / Restart), so recording a restored answer never loads Howler. A key is added to it only when the cue actually runs, so a late verdict that is dropped (`stillCurrent` false) can still sound on the right question.
- Unchanged: `captureRun` / `stillCurrent` (the late-verdict protection), `stopCues` on navigation, the once-per-key dedupe in `SoundService`.

## Verification

- Jest: `sound-player.service.spec.ts` (heard keys silent, no Howler load, other keys still play, reset re-enables, a played cue is remembered), `selectedoption-verdict-sound.spec.ts` (restored verdict silent and registered, live verdict plays, unknown verdict never registered, which publisher is audible, an unchanged republish after the click is a no-op).
- Headless probe (`a11y-patches/probe-sound-replay.js`, real app, Howler `play` hooked): before the fix a refresh on an answered question and Previous to a restored question both sounded; after it they are silent, while a live wrong/correct pick, a new answer after a refresh, and revisits without a refresh behave as before (live sounds once, revisits silent).
- Playwright `e2e/verdict-sound-restore.spec.ts` (3 tests; written, NOT yet run).
- Note when probing: after a reload Howler queues a cue until its audio has loaded and then calls `play` again for the same cue, so a hook on `play` shows TWO calls for ONE audible cue. That is not a duplicate cue.

## Legacy click-time duplicate cue: investigated, not changed

`qqc-timer-effect.stopTimerIfAllCorrectSelected` plays `correct` at click time when the client-side options show every correct option selected. In the running app it never fires: with call stacks hooked on Howler, a live single-answer pick, a wrong-then-correct pick and a COMPLETED multi-answer question (Directives) each produced exactly one cue, all through `playAuthorizedVerdict`. The client options no longer carry the correct flags (the check is server-side), so `totalCorrect` is 0. It looks unreachable in the API configuration, but it was NOT removed: a build or fallback that still ships an answer key (for example a StackBlitz copy) could reach it. Removing it is a separate decision; if wanted, confirm no configuration supplies `correct` flags first.
