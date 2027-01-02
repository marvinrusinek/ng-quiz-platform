# Typed / pasted URL to a correctly answered question: its explanation (FET) is restored (RESOLVED, 2027-01-02)

**Status: resolved and verified manually by the owner on localhost and GitHub Pages.** Fix: commit `a9dc81db`, regression tests `3406d582`; released as `main` 3406d582 / gh-pages 79e8e999.

## Symptom

TypeScript Quiz: answer Q1 correctly (its explanation shows), move on, then change the address-bar URL back to Q1 (also Q4 to Q1, Q4 to Q2, Q2 to Q1): the question text showed instead of the explanation. The Previous button and a browser reload showed the explanation. Options, score and dots were already restored in every case.

## Cause: not a regression

The heading model (`shouldShowFet` in `services/verdict/heading-model.ts`) has a documented rule, the "November 22 rule": a DIRECT URL ENTRY opens on the question text, whatever the stored verdict says. Its only exception was a browser reload of a question answered correctly (`directEntryIsReload`). A typed, pasted or history URL is a full page load of type `navigate` / `back_forward`. TODO #80 made such a load restore the attempt in progress (options, score, dots: `isExistingAttemptLoad`) but the heading kept the old rule. Every deployed build back to 2026-12-26 behaved the same way.

## Behaviour now

A direct entry within an attempt that is still IN PROGRESS in this tab restores the explanation of a question the verdict says was answered correctly, exactly like Previous and reload. Everything else keeps the November 22 rule: a fresh tab, another quiz, a completed attempt (results reached), a question that was not answered correctly (unanswered, wrong, partial multi-answer, expired), Interview Mode (deferred feedback), a cold load with no options yet. No verdict request is made while restoring (the stored verdict is used).

## Implementation

- `heading-model.ts`: new optional input `directEntryResumesAttempt`; the direct-entry exception is `(directEntryIsReload || directEntryResumesAttempt) && verdictAnsweredCorrectly`. `directEntryIsReload` keeps meaning a browser reload.
- `heading-inputs.ts`: `directEntryResumesAttempt` is computed only for a direct entry that is not a reload, from `selectedOptionService.isExistingAttemptLoad()`.
- `state/selectedoption.service.ts`: the existing private check is exposed as `isExistingAttemptLoad()` (reuses `existing-attempt.ts`: this quiz's validated progression record, taken from the question URL, and no completed result for it).

## Tests

`heading-inputs-resume-attempt.spec.ts` (7), `heading-model.spec.ts` (the November 22 assertion narrowed, 4 new), `selectedoption.characterization.spec.ts` (API list), `e2e/fet-typed-url-existing-attempt.spec.ts` (correct, wrong-then-correct, completed multi-answer, Q4 to Q1/Q2/Q3, Q2 to Q1, fresh tab, partial multi-answer, unanswered). Remote: scope=groups 144/144, a 12-spec targeted run 96/96, the new spec x2 20/20.

## If it ever appears to "still happen"

1. Confirm the build: the fix must be in the checkout (`git merge-base --is-ancestor 3406d582 HEAD`), on `origin/main`, and in the deployed gh-pages commit ("Deploy 3406d582" or later). It was first reported as "still occurring" while it was only on a side branch.
2. GitHub Pages is a PWA: the service worker serves the cached version until it detects the new `ngsw.json`. Open `/ngsw/state`: the "Latest manifest hash" must be that of the deployed `ngsw.json`. An attempt started on the old build picks up the new version on the first navigation after the deploy and keeps its answers (verified with a local old-to-new swap).
