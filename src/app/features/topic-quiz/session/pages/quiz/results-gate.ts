import { untracked, type WritableSignal } from '@angular/core';

import type { QuizNavigationService } from '@features/topic-quiz/session/flow/quiz-navigation.service';
import type { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { SHOW_RESULTS_MSG } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { hasResultsReachedMarker } from '@features/topic-quiz/session/state/results-reached-marker';
import {
  returnedToLastQuestionIndex,
  shouldShowResults
} from '@features/topic-quiz/session/state/results-visibility';

/**
 * What the Results gate reads and does. The rules themselves already live in `results-visibility.ts` and `results-reached-marker.ts`; this
 * only wires them to the component's signals, so every reactive read and every non-reactive read stays exactly where it was.
 */
export interface ResultsGateDeps {
  readonly quizService: Pick<
    QuizService,
    | 'questions'
    | 'questionsSig'
    | 'quizId'
    | 'getCurrentQuizId'
    | 'getCurrentAttemptId'
    | 'getCurrentQuestionIndex'
    | 'setCurrentQuestionIndex'
  >;
  /** The component's own quiz id (the service's id is the fallback). */
  readonly quizId: () => string;
  /** The `quizId` route parameter of the current snapshot (the last fallback). */
  readonly routeQuizId: () => string | null;
  readonly totalQuestions: () => number;
  readonly currentQuestionIndex: WritableSignal<number>;
  /** The URL-aware current question index. */
  readonly effectiveQuestionIndex: () => number;
  /** 0-based question index straight off the URL, or -1. */
  readonly urlQuestionIndex: () => number;
  /**
   * May Results NOT be shown or submitted right now, going by the verdicts? Two layers: a quiz-wide BACKSTOP (any question's check still in
   * flight or failed; see `QuestionVerdictService.hasBlockingVerdicts`) and the FINAL question's own submission policy.
   */
  readonly blockedByVerdicts: () => boolean;
  /** May the FINAL question submit to Results (its own backend-verified answer or an authoritative expiry)? */
  readonly finalQuestionCanSubmit: () => boolean;
  readonly selectionMessage: () => string;
  readonly hasUserInteracted: (index: number) => boolean;
  readonly forceNextButtonMessage: (index: number, options: { isLastQuestion: boolean }) => void;
  readonly markForCheck: () => void;
  readonly navigatingToResults: WritableSignal<boolean>;
  readonly finishAttemptAndGoToResults: QuizNavigationService['finishAttemptAndGoToResults'];
}

export interface ResultsGate {
  /** Is the Show Results button shown? (Visibility; whole-quiz eligibility is `eligible`.) */
  readonly visible: () => boolean;
  /** Is it allowed (enabled, and enforced again by `advance`)? */
  readonly eligible: () => boolean;
  /** Body of the effect that re-asserts the Show Results message after a return from Results. */
  readonly restoreMessageOnReturn: () => void;
  /** Finalize the attempt and go to Results (guarded: not while navigating, not while blocked). */
  readonly advance: () => void;
}

/**
 * The Results gate of the quiz page: shown AND enabled once the LAST question's own answer is backend-verified.
 *
 *  - VISIBLE: this is the last question and ITS OWN answer has been backend-verified (correct, incorrect or partial) or carries an
 *    authoritative expired verdict, or this attempt already reached Results (the round-trip marker).
 *  - ENABLED / allowed: the same, plus the safeguards: no check anywhere in flight or failed.
 *
 * Earlier questions are NOT required to be answered, however the last question was reached (typed URL, progress dot, Next). Skipped
 * questions stay unanswered: nothing is fabricated for them, and nothing reveals an explanation for an incorrect or partial answer.
 * The component keeps the DOM focus handling; this owns no state of its own.
 */
export function createResultsGate(d: ResultsGateDeps): ResultsGate {
  const activeQuizId = (): string =>
    d.quizId() || d.quizService.quizId || d.routeQuizId() || '';

  const hasReachedResultsThisAttempt = (): boolean =>
    hasResultsReachedMarker(activeQuizId(), () => d.quizService.getCurrentAttemptId());

  const eligible = (): boolean => !d.blockedByVerdicts();

  const visible = (): boolean => {
    const serviceCount = d.quizService.questions?.length || 0;
    const effectiveTotal = Math.max(d.totalQuestions(), serviceCount);
    const idx = d.effectiveQuestionIndex();
    // The URL is authoritative for "which question am I on". On a rebuilt component (browser Back from Results) the effective index can
    // still read 0 while the payload settles, which would never re-show the button.
    const urlIdx = d.urlQuestionIndex();
    // Every reactive read stays HERE, and the marker and the verdict are passed as thunks so they are read exactly when they always were:
    // only on the last question, the marker first (coming back from Results this must not depend on the rebuilt component's question
    // payload), then THIS question's own verified answer.
    return shouldShowResults({
      effectiveTotal,
      idx,
      urlIdx,
      hasReachedResults: hasReachedResultsThisAttempt,
      canSubmitFinal: d.finalQuestionCanSubmit
    });
  };

  const restoreMessageOnReturn = (): void => {
    // Reactive deps. Reading the message itself is what makes this self-healing: if the init/reset cascade later stomps it with a
    // baseline, this effect re-runs and re-asserts, instead of a one-shot write that gets lost.
    const currentMsg = d.selectionMessage();
    d.quizService.questionsSig();
    const signalIdx = d.currentQuestionIndex();
    const total = Math.max(d.totalQuestions(), d.quizService.questions?.length || 0);
    if (total <= 0) return;

    const idx = returnedToLastQuestionIndex(d.urlQuestionIndex(), signalIdx, total);
    if (idx === null) return;

    if (!hasReachedResultsThisAttempt()) return;

    // Once the user clicks on the restored question the normal pipeline owns the message again: stop asserting so we never fight a real
    // selection.
    if (d.hasUserInteracted(idx)) return;
    if (currentMsg === SHOW_RESULTS_MSG) return;

    untracked(() => {
      // The message is keyed on the service's current index, so an override pushed at `idx` is ignored while that index is still the stale
      // 0 from the missed NavigationEnd. Repair it first: the same pair of writes the route handler performs, just not skipped.
      if (d.currentQuestionIndex() !== idx) d.currentQuestionIndex.set(idx);
      if (d.quizService.getCurrentQuestionIndex() !== idx) {
        d.quizService.setCurrentQuestionIndex(idx);
      }
      d.forceNextButtonMessage(idx, { isLastQuestion: true });
      d.markForCheck();
    });
  };

  const advance = (): void => {
    if (d.navigatingToResults()) return;

    // FINALIZATION GATE. Both entry points (the button and the keyboard shortcut in quiz-setup.service) funnel through here, so the
    // invariant is enforced once. Scoring must not run while a check is in flight or has failed: the result would either come from a
    // superseded verdict or from the local answer key. The button is DISABLED in the same states, so this is a backstop.
    if (!eligible()) return;

    d.navigatingToResults.set(true);

    // Finalize, record elapsed time, mark the Results round trip, navigate: in that order, in QuizNavigationService.
    d.finishAttemptAndGoToResults({
      currentQuestionIndex: d.currentQuestionIndex(),
      finalizeQuizId: d.quizId() || d.quizService.quizId || '',
      resultsQuizId: () =>
        d.quizId() ||
        d.quizService.quizId ||
        d.quizService.getCurrentQuizId() ||
        d.routeQuizId() ||
        ''
    });
  };

  return { visible, eligible, restoreMessageOnReturn, advance };
}
