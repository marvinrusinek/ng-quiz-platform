import { afterNextRender, effect, signal, type Injector } from '@angular/core';

import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import { loadedNavigationType } from '@shared/utils/direct-entry';
import { focusWithRing } from '@shared/utils/focus-ring';
import { arrivalFocusTarget, shouldFocusAdvanceOnRevisit } from './revisit-advance-focus';

/**
 * What the focus controller reads and does. Everything is a function so the controller never sees the component, and so every reactive read
 * happens where it always did (inside the effect that reads it, in the same order). The element lookups stay in the component (its
 * `viewChild` queries); they are handed in as functions returning the element or undefined.
 */
export interface QuizFocusDeps {
  readonly injector: Injector;
  readonly currentQuestionIndex: () => number;
  readonly verdictState: () => QuestionVerdictState | null;
  readonly announcementSeq: () => number;
  readonly announceQuestionArrival: () => void;
  readonly timerExpired: () => boolean;
  readonly liveTimerExpiry: () => boolean;
  readonly wasInteractedThisVisit: (index: number) => boolean;
  /** The question the document was loaded onto (a reload or a typed URL), or null. */
  readonly directEntryIndex: () => number | null;
  /** The rendered question payload; the arrival waits until it has options. */
  readonly questionView: () => { options?: unknown[] } | null | undefined;
  readonly shouldShowNextButton: () => boolean;
  readonly nextEnabled: () => boolean;
  /** Show Results is shown AND allowed. */
  readonly resultsAvailable: () => boolean;
  readonly nextButton: () => HTMLButtonElement | undefined;
  readonly showResultsButton: () => HTMLButtonElement | undefined;
  readonly questionText: () => HTMLElement | undefined;
  /** The header (a signal read: its creation re-runs the arrival); `focusLogo` reports whether the logo really holds focus. */
  readonly header: () => { focusLogo: () => boolean } | undefined;
}

export interface QuizFocusController {
  /**
   * Registers the arrival effect. Called from the component's constructor so that it is created in the same position as before relative to
   * the component's other effects.
   */
  readonly startArrival: () => void;
}

/**
 * The quiz page's focus choreography: where focus goes when a question arrives, and the two hand-offs to the button that moves on (after a
 * correct answer given now or restored by a reload, and after revisiting a resolved question). One instance per component; all its state
 * (the latches, the arrival bookkeeping, the verified-answer baselines) is local to this call. Call it once, from a field initializer: it
 * creates the two hand-off effects immediately.
 */
export function createQuizFocusController(d: QuizFocusDeps): QuizFocusController {
  let focusedForResolutionIndex: number | null = null;
  let seqWhenResolved: number | null = null;
  /**
   * The announcement count seen while THIS question's current answer was being verified (phase `checking`). ariaNotify() delivers the outcome
   * in the same flush that the verdict resolves, so "announced after resolution" can already be true when the resolution is first seen
   * (the completing pick of a multi-answer question). Anything counted after this baseline belongs to the answer being resolved; an earlier
   * partial or wrong answer's announcement does not (each answer re-enters `checking` and moves the baseline). Per question index.
   */
  let checkingBaseline: { idx: number; seq: number; focused: Element | null } | null = null;
  effect(() => {
    const idx = d.currentQuestionIndex();
    const state = d.verdictState();
    const announced = d.announcementSeq();
    if (state?.phase === 'checking')
      checkingBaseline = { idx, seq: announced, focused: document.activeElement };
    const resolvedCorrect =
      state?.phase === 'resolved' && state.isResolvedCorrect === true;
    if (!resolvedCorrect) {
      seqWhenResolved = null;
      if (focusedForResolutionIndex === idx)
        focusedForResolutionIndex = null;
      return;
    }
    if (seqWhenResolved === null) seqWhenResolved = announced;
    if (focusedForResolutionIndex === idx) return;
    if (d.timerExpired()) return;
    // Two ways in. (1) An answer given on THIS visit: wait until its outcome has been announced. (2) A browser RELOAD of this question
    // (the direct-entry question): the restored correct verdict is the state, there is no new outcome to announce, and the arrival
    // focus on the header logo must already be in place so Next is focused AFTER it, not stolen by it. A revisit (Previous / Next /
    // dots) is neither: it clears the direct entry, so it never moves focus.
    const answeredNow = d.wasInteractedThisVisit(idx);
    const restoredByReload =
      !answeredNow &&
      loadedNavigationType() === 'reload' &&
      d.directEntryIndex() === idx &&
      arrivalFocusedIndex() === idx;
    if (!answeredNow && !restoredByReload) return;
    const announcedBaseline =
      checkingBaseline?.idx === idx ? checkingBaseline.seq : seqWhenResolved;
    if (answeredNow && announced <= announcedBaseline) return; // the outcome has not been announced yet
    const isLast = !d.shouldShowNextButton();
    const enabled = isLast
      ? d.resultsAvailable()
      : d.nextEnabled();
    if (!enabled) return;
    focusedForResolutionIndex = idx;
    afterNextRender(
      () => {
        const button = isLast ? d.showResultsButton() : d.nextButton();
        if (!button || button.disabled) return;
        // The user may have moved to another question since this was queued: never take focus back.
        if (d.currentQuestionIndex() !== idx) return;
        // Nor from a control the user moved to on this question while the answer was still being verified (the element that held focus
        // when the check began, still in the page, no longer has it).
        const held = checkingBaseline?.idx === idx ? checkingBaseline.focused : null;
        if (held?.isConnected && document.activeElement !== held) return;
        // A visible ring even though this focus is programmatic (a mouse click on an option makes :focus-visible not match); kept for
        // as long as the button really holds focus, including across a window blur (see focusWithRing).
        focusWithRing(button, 'auto-focus-ring');
      },
      { injector: d.injector }
    );
  });
  // Identity latch for the route-focus effect below: the question index
  // this component last moved focus FOR. Gates on currentQuestionIndex()
  // actually changing to a NEW value — not a one-shot boolean — so Next/
  // Previous (which reuse this same instance) refocus too, while an
  // answer click, a feedback update, or a timer tick (none of which change
  // this index) never re-trigger it.
  // The question whose arrival focus has SUCCEEDED (set only after the logo really holds focus), and the one whose
  // attempt is queued for after the next render (so repeated effect runs queue it only once).
  let lastFocusedQuestionIndex: number | null = null;
  let pendingFocusIndex: number | null = null;
  /** The question whose arrival focus (the header logo) has been placed; a signal so the Next-focus restore after a refresh can wait for it. */
  const arrivalFocusedIndex = signal<number | null>(null);
  /**
   * Set with `arrivalFocusedIndex`, for an arrival by in-quiz navigation only (Previous, Next, the dots, the keyboard): the element that
   * holds the arrival focus (the header logo), and the announcement count BEFORE the question-arrival announcement was queued. Both are
   * null for the initial arrival (a cold start, a reload, "back to the last question"), which has no arrival announcement.
   */
  let arrivalFocusElement: Element | null = null;
  let arrivalAnnouncementBaseline: number | null = null;

  /**
   * Revisiting a RESOLVED question moves focus to the button that moves on, like answering it does (focusAdvanceOnCorrectResolution
   * above, which owns an answer given on THIS visit and a reload): Next, or Show Results on the final question.
   *  - resolved means what the backend says: a confirmed CORRECT resolution or an `expired` verdict (a timed-out question). Nothing
   *    else (unanswered, a wrong or partial answer, a check in flight or failed) ever gets this focus;
   *  - a revisit only: an arrival by in-quiz navigation (the arrival focus on the header logo is in place and its arrival announcement has
   *    been DELIVERED, so the button name is neither talked over nor repeated). Not an answer given on this visit, not the live expiry
   *    of this visit (the explanation and its announcement own that), and not the initial arrival;
   *  - the destination must be enabled (Next) or shown and allowed (Show Results), and rendered: the focus call is in the render hook;
   *  - once per arrival, and only if the user has not moved focus since the arrival focus (a Tab, a click).
   * Nothing is restarted, re-verified, re-announced or scored: it only moves focus. The persistent pulse (advanceCue) is unchanged.
   */
  let revisitFocusedFor: number | null = null;
  effect(() => {
    const idx = d.currentQuestionIndex();
    const state = d.verdictState();
    const announced = d.announcementSeq();
    const arrived = arrivalFocusedIndex() === idx;
    // Leaving the question ends its arrival: coming back later is a new one.
    if (revisitFocusedFor !== null && revisitFocusedFor !== idx)
      revisitFocusedFor = null;
    const isLast = !d.shouldShowNextButton();
    const destinationEnabled = isLast
      ? d.resultsAvailable()
      : d.nextEnabled();
    if (
      !shouldFocusAdvanceOnRevisit({
        arrived,
        arrivalAnnouncementBaseline: arrivalAnnouncementBaseline,
        announced,
        alreadyFocusedThisArrival: revisitFocusedFor === idx,
        phase: state?.phase,
        isResolvedCorrect: state?.isResolvedCorrect,
        answeredThisVisit: d.wasInteractedThisVisit(idx),
        liveTimerExpiry: d.liveTimerExpiry(),
        destinationEnabled
      })
    )
      return;
    revisitFocusedFor = idx;
    afterNextRender(
      () => {
        if (d.currentQuestionIndex() !== idx) return;
        // The user moved on since the arrival focus (a Tab, a click): never take focus back.
        const active = document.activeElement;
        if (
          active &&
          active !== document.body &&
          active !== arrivalFocusElement
        )
          return;
        const button = isLast ? d.showResultsButton() : d.nextButton();
        if (!button || button.disabled) return;
        focusWithRing(button, 'auto-focus-ring');
      },
      { injector: d.injector }
    );
  });


  const startArrival = (): void => {
    // Start each question at the existing top-left logo link, including
    // initial entry and Next/Previous. Same-question answer, feedback and
    // timer updates must not reclaim focus. No Tab-order changes or
    // window-focus handlers are needed.
    // Keep the existing Next/Previous arrival announcement; cold entry
    // still uses focus alone. Narrator speech and cursor geometry need a
    // manual retest with this new focus target.
    effect(() => {
      const idx = d.currentQuestionIndex();
      const qa = d.questionView();
      // Reading the header signal makes this effect run again when the header is created, so an attempt that found no
      // header is retried then — no timers or polling.
      d.header();
      const ready = !!qa?.options?.length;
      if (!ready) return;
      if (
        idx === lastFocusedQuestionIndex ||
        idx === pendingFocusIndex
      )
        return;
      const isInitialArrival = lastFocusedQuestionIndex === null;
      pendingFocusIndex = idx;

      // afterNextRender's callback is automatically cancelled by Angular if
      // `injector` (the component) is destroyed before the next
      // render happens — e.g. the user navigates away to Results entirely
      // while this is still pending — so no extra destroy-guard is needed.
      // It also runs strictly AFTER OptionInteractionEffectsService's own
      // Q→Q cleanup (a synchronous effect that clears the announcer on
      // every index change) has already run for this SAME transition, so
      // that cleanup's clear can never land after this write and wipe it
      // out — the two are different effects on different components, with
      // no other ordering guarantee between them.
      afterNextRender(
        () => {
          pendingFocusIndex = null;
          // Ignore a queued transition superseded by faster navigation.
          if (d.currentQuestionIndex() !== idx) return;
          // The arrival focus goes to the QUESTION TEXT (like Interview Mode), except for a resolved revisit and a reload, which keep the
          // header logo so Next / Show Results takes focus after it (see arrivalFocusTarget). Nothing is consumed if the target could not
          // be focused (not rendered yet, no header): the effect retries when its inputs next change.
          const verdict = d.verdictState();
          const target = arrivalFocusTarget({
            isInitialArrival,
            reloaded:
              loadedNavigationType() === 'reload' &&
              d.directEntryIndex() === idx,
            phase: verdict?.phase,
            isResolvedCorrect: verdict?.isResolvedCorrect,
            answeredThisVisit: d.wasInteractedThisVisit(idx),
            liveTimerExpiry: d.liveTimerExpiry()
          });
          if (target === 'question-text') {
            const text = d.questionText();
            if (!text?.textContent?.trim()) return;
            // The page is brought to the top BEFORE the text takes focus (as Interview Mode does): Next / Previous / the dots scroll
            // there smoothly after the navigation settles, which is after this focus, and Narrator's rectangle is drawn where the text
            // is at the moment of focus, so a scroll that follows leaves it behind. At the top already, that later scroll does nothing.
            if (window.scrollY > 0) {
              window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
            }
            // The same heading node serves every question: blur first so that a real focus event reaches Narrator for the new one.
            if (document.activeElement === text) text.blur();
            text.focus({ preventScroll: true });
            if (document.activeElement !== text) return;
            // The focus itself announces the question: no second (arrival) announcement, and no revisit focus (it is unresolved).
            arrivalFocusElement = text;
            arrivalAnnouncementBaseline = null;
            lastFocusedQuestionIndex = idx;
            arrivalFocusedIndex.set(idx);
            return;
          }
          if (!d.header()?.focusLogo()) return;
          // For the revisit focus (focusAdvanceOnResolvedRevisit): who holds the arrival focus, and the announcement count before this
          // arrival's own announcement is queued. Only an in-quiz navigation announces its arrival.
          arrivalFocusElement = document.activeElement;
          arrivalAnnouncementBaseline = isInitialArrival
            ? null
            : d.announcementSeq();
          lastFocusedQuestionIndex = idx;
          arrivalFocusedIndex.set(idx);
          if (!isInitialArrival) {
            d.announceQuestionArrival();
          }
        },
        { injector: d.injector }
      );
    });

  };

  return { startArrival };
}
