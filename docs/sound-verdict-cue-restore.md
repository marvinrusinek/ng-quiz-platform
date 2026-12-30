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

- `SoundPlayerService.playAuthorizedVerdict` (the only caller: `SelectionVerdictCoordinator.playCues`, which `SelectedOptionService.setUiSelectedTextsForQuestion` feeds), which plays through `SoundService.playAuthorizedVerdict`.
- There is no other path to the correct / incorrect cue (the legacy click-time cue and `SoundService.playOnceForOption` were removed 2026-12-30, see the last section); `sound-single-cue-path.spec.ts` pins that.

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

## Legacy click-time duplicate cue: REMOVED 2026-12-30 (TODO closed)

`qqc-timer-effect.stopTimerIfAllCorrectSelected` played `correct` at click time when the client-side options showed every correct option selected, and also stopped the timer from there. It could never fire in the app: the questions endpoint returns options with only a `text` key (checked on the live site and on localhost: 36 options, 0 `correct` keys), nothing assigns `.correct` to them, and only `main.ts` bootstraps the app (API verdict adapter). Earlier call-stack hooking on Howler (single pick, wrong-then-correct, completed multi-answer) saw exactly one cue per live answer, all through `playAuthorizedVerdict`. A build that still shipped an answer key would have sounded each answer twice, so it was removed together with its caller (`QqcOrchSelectionService`), the `SoundPlayerService` and `OptionIdResolverService` injections it needed in `QqcTimerEffectService`, and the unused `SoundService.playOnceForOption`.

- **Timer stopping is verdict-driven and unchanged**: `OptionInteractionService.stopTimerIfAnswerCorrect` and `SharedOptionClickService.maybeStopTimerWhenAllCorrect` stop the clock from the verdict (option-interaction-timer-stop.spec.ts, timer-stop-authority.spec.ts; Playwright `e2e/timer-stop-on-correct.spec.ts`: a correct pick stops it, a wrong pick does not, a partial multi-answer selection does not and the final required pick does).
- **One cue per live answer, silence on refresh and revisit**: unchanged (selectedoption-verdict-sound.spec.ts, sound-player.service.spec.ts, verdict-cue.spec.ts, `e2e/verdict-sound-restore.spec.ts`).
- **Guard**: `sound-single-cue-path.spec.ts` fails if a click-time cue, a by-name `SoundPlayerService.play` caller, or a second `playAuthorizedVerdict` caller appears.
- Kept: `SoundPlayerService.play(name)` itself (now without callers outside its own spec; a separate, optional cleanup).
