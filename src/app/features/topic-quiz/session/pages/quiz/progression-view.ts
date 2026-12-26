import { computed, type Signal } from '@angular/core';

import type { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import type { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import type { TimerService } from '@features/topic-quiz/session/services/timer/timer.service';
import { verdictStateForDisplayIndex } from '@features/topic-quiz/session/services/verdict/authorized-correctness';
import {
  blocksIntermediateProgression,
  questionBlocksResults
} from '@features/topic-quiz/session/services/verdict/progression-gate';
import {
  buildVerdictNotice,
  type VerdictNotice
} from '@features/topic-quiz/session/services/verdict/verdict-notice';
import { isNextEnabled } from './next-enabled';

/**
 * What the progression view model reads. Everything reactive comes in as a signal, a signal-reading accessor or a service member that is a
 * signal; the quiz service's quiz id, question list and current index are read NON-reactively on purpose (as they always were), so they stay
 * plain properties and methods of the quiz service.
 */
export interface ProgressionViewDeps {
  readonly quizService: QuizService;
  readonly verdicts: QuestionVerdictService;
  readonly timer: Pick<TimerService, 'expiredForQuestionIndexSig' | 'expiredOnArrivalSig'>;
  /** The click-time `isButtonEnabled` signal of the next-button state. */
  readonly nextButtonEnabled: () => boolean;
  /** The explanation a live timer expiry revealed (the announcer's `timeoutExplanation` signal). */
  readonly timeoutExplanation: () => { index: number; text: string } | null;
  readonly currentQuestionIndex: () => number;
  /** The component's own quiz id (the quiz service's id is the fallback). */
  readonly quizId: () => string;
}

export interface ProgressionView {
  /** The CURRENT question's backend verdict state, or null if it has none yet. */
  readonly verdictState: Signal<QuestionVerdictState | null>;
  /** May the user NOT move past this intermediate question (Next, keyboard advancement, a forward dot-jump)? */
  readonly blocksProgression: Signal<boolean>;
  /** May the FINAL question submit to Results? */
  readonly finalQuestionCanSubmit: Signal<boolean>;
  /** Has the timer already run out for the CURRENT question? Plain function (reads a signal and a non-reactive index). */
  readonly timerExpired: () => boolean;
  /** A LIVE timer expiry for the current question only (not one restored on arrival). */
  readonly liveTimerExpiry: Signal<boolean>;
  /** The explanation a LIVE timer expiry revealed for the current question, as plain text; '' otherwise. */
  readonly timeoutExplanationSpoken: Signal<string>;
  /** Recovery notice for a FAILED answer check, or null. */
  readonly verdictNotice: Signal<VerdictNotice | null>;
  /** Is the Next button enabled? */
  readonly nextEnabled: Signal<boolean>;
  /** May Results NOT be shown or submitted right now, going by the verdicts? (Visibility is decided elsewhere.) */
  readonly resultsBlockedByVerdicts: () => boolean;
}

/**
 * The progression view model: whether Next and Show Results may be used, what the verdict notice says, and what a live timer expiry
 * announces. It owns no state; it only derives it, and the rules themselves live in the pure helpers it calls (`progression-gate`,
 * `next-enabled`, `verdict-notice`). What this function pins down is the WIRING: which signal each derivation reads, in which order, and
 * which reads are deliberately non-reactive. Call it once, after the signals it is given exist (a constructor or field initializer).
 */
export function createProgressionView(d: ProgressionViewDeps): ProgressionView {
  /**
   * `d.verdicts.states()` is read FIRST, unconditionally, purely to put QuestionVerdictService's reactive state signal into this computed's
   * dependency set before anything else runs. `verdictStateForDisplayIndex` reads `quizService.quizId`/`getQuestionsInDisplayOrder()` as
   * plain, NON-reactive property/method access and early-returns `null` when either is momentarily unavailable (e.g. a brief window right
   * after Restart, while the route/quizId is still settling). A computed's dependency set is only what it read on its LAST run, so if that
   * early return fires on the FIRST evaluation, the states signal is never read at all, and the verdict later resolving correctly can never
   * invalidate this memo again: Next stays stuck on whatever this computed decided that one time, forever. Reading the signal
   * unconditionally first guarantees this computed re-evaluates on every future verdict change no matter how the FIRST evaluation went.
   */
  const verdictState = computed(() => {
    d.verdicts.states();
    return verdictStateForDisplayIndex(
      d.quizService,
      d.currentQuestionIndex(),
      d.verdicts
    );
  });

  /**
   * Has the timer already run out for the CURRENT question? Read directly by both gates below (not only through one of them), so Next and
   * Results share the identical expiry carve-out.
   */
  const timerExpired = (): boolean =>
    d.timer.expiredForQuestionIndexSig() === d.quizService.getCurrentQuestionIndex();

  /**
   * May the user move past this INTERMEDIATE question: Next, keyboard advancement, and a forward dot-jump all read exactly this.
   * Backend-verdict only: never `option.correct`, never any other client-side answer data. A DIFFERENT, deliberately separate policy
   * governs the FINAL question's own submission (`finalQuestionCanSubmit`).
   *
   * See `blocksIntermediateProgression` for the rule: at least one option selected with a completed backend response (a resolved or
   * incomplete verdict, correct or not), or a server-confirmed `expired` phase, unblocks. Nothing selected, a check still in flight, or a
   * failed check blocks. Leaving this way never marks an incorrect or partial answer correct, awards nothing and reveals no explanation.
   *
   * Timer expiry is checked FIRST, ahead of the verdict: once the countdown has run out for this question, progression must not wait on
   * `revealExpiredQuestion()`, which may still be pending or could itself fail; that request only fetches the reveal text, it does not
   * gate advancing. Expiry is server-authorized (the signed per-question deadline), not a client claim.
   */
  const blocksProgression = computed<boolean>(() => {
    if (timerExpired()) return false;
    const state = verdictState();
    return blocksIntermediateProgression(
      state?.phase,
      (state?.selectedOptionTexts.length ?? 0) > 0,
      state?.isResolvedCorrect ?? null
    );
  });

  /**
   * May the FINAL question submit to Results? The SAME rule as every earlier question: a backend-verified attempt (correct, incorrect or
   * partial) or an authoritative expired verdict. Unanswered, in-flight, failed, or a local timeout the server has not confirmed, blocks
   * Results. Unlike Next (`blocksProgression`), a local timer expiry is not enough here.
   */
  const finalQuestionCanSubmit = computed<boolean>(() => {
    const state = verdictState();
    return !questionBlocksResults(
      state?.phase,
      (state?.selectedOptionTexts.length ?? 0) > 0,
      state?.isResolvedCorrect ?? null
    );
  });

  /**
   * A LIVE timer expiry for the CURRENT question only: it mirrors heading-inputs.ts's own `isTimedOut` exactly (a stale "already expired
   * before this visit" revisit is excluded through `expiredOnArrivalSig`), not the simpler check of `timerExpired`.
   */
  const liveTimerExpiry = computed<boolean>(() => {
    const idx = d.currentQuestionIndex();
    const efi = d.timer.expiredForQuestionIndexSig?.();
    const eoa = d.timer.expiredOnArrivalSig?.();
    return efi === idx && eoa !== idx;
  });

  /**
   * The explanation a LIVE timer expiry revealed for the CURRENT question, as plain text; '' otherwise. While it is set, the heading's
   * visible copy is hidden from assistive technology and ONE exposed text node carries this text (the verified exposed-text pattern), so
   * Narrator reads the whole explanation as one phrase inside one rectangle instead of one stop per wrapped line.
   */
  const timeoutExplanationSpoken = computed<string>(() => {
    const explanation = d.timeoutExplanation();
    return explanation &&
      explanation.index === d.currentQuestionIndex() &&
      liveTimerExpiry()
      ? explanation.text
      : '';
  });

  /**
   * Recovery notice for a FAILED (or timed-out) answer check. A failed `/check` is never a verdict (nothing is scored and nothing
   * advances), but silently leaving the question blocked was a dead end: this says so, and offers a retry of the CURRENT question's
   * unchanged selection. When the failure is on another question it says that instead (Results stays unavailable until that one is
   * retried). Null when nothing has failed.
   */
  const verdictNotice = computed<VerdictNotice | null>(() => {
    const current = verdictState();
    const quizId = d.quizId() || d.quizService.quizId || undefined;
    return buildVerdictNotice(current?.phase, d.verdicts.hasFailedVerdicts(quizId));
  });

  /**
   * Clicking an option enables the legacy `isButtonEnabled` signal on its own (single: deterministic on first click; multi: on any
   * selection) before the backend has said anything about correctness. `blocksProgression` is the override: it is backend-verdict-only
   * and wins whenever it says no, regardless of what the click-time signal already set.
   */
  const nextEnabled = computed(() =>
    isNextEnabled(d.nextButtonEnabled(), blocksProgression(), verdictState()?.phase)
  );

  /**
   * May Results NOT be shown/submitted right now? Two layers: a quiz-wide BACKSTOP (any question's check still in flight or failed; see
   * `QuestionVerdictService.hasBlockingVerdicts`), and the FINAL question's own submission policy (`finalQuestionCanSubmit`).
   */
  const resultsBlockedByVerdicts = (): boolean => {
    const quizId = d.quizId() || d.quizService.quizId || undefined;
    if (d.verdicts.hasBlockingVerdicts(quizId)) return true;
    return !finalQuestionCanSubmit();
  };

  return {
    verdictState,
    blocksProgression,
    finalQuestionCanSubmit,
    timerExpired,
    liveTimerExpiry,
    timeoutExplanationSpoken,
    verdictNotice,
    nextEnabled,
    resultsBlockedByVerdicts
  };
}
