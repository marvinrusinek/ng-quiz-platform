import { Service, inject } from '@angular/core';


import { Option, QuizQuestion, SelectedOption } from '@shared/models';

import { QuizPersistenceService } from '@features/topic-quiz/session/state/quiz-persistence.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizShuffleService } from './quiz-shuffle.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';

import {
  evaluateSelectionOutcome,
  getResolvedCorrectOptionEntries,
  hasOptimisticCorrectSelection
} from './dot-selection-matching';
import {
  reconcileWithConfirmed,
  currentDotClass,
  DotResolved,
  DotStatus,
  nonCurrentDotClass
} from './dot-class';
import { earnedDotStatus, isEarnedExpiredUnanswered } from './dot-earned-verdict';
import {
  decideCachedShortCircuit,
  decideCurrentNoSelection,
  decideEarlyAuthoritativeNonCurrent,
  decideRefreshOrFresh,
  isQuizFreshAtQuestionOne
} from './dot-early-exit';
import {
  fallbackOptionsFor,
  resolveSelectionsForQuestion
} from './dot-selection-retrieval';
import { DotDecision, ScoredDotFacts, decideScoredDot } from './dot-scored-evaluation';
import { resolveIsMultiAnswer } from '@shared/utils/question-type-authority';


/** The fields every dot computation is keyed by. */
interface DotQuestionParams {
  index: number;
  quizId: string;
  currentQuestionIndex: number;
  optionsToDisplay: Option[];
  currentQuestion: QuizQuestion | null;
  questionsArray: QuizQuestion[];
}

/** Dot-question fields plus the selections to judge (no quiz id needed). */
type SelectionEvalParams = Omit<DotQuestionParams, 'quizId'> & {
  selections: SelectedOption[];
};

type DotMaps = {
  dotStatusCache: Map<number, DotStatus>;
  pendingDotStatusOverrides: Map<number, DotResolved>;
  activeDotClickStatus: Map<number, DotResolved>;
};

/** Public input shape for getQuestionStatus. */
type GetQuestionStatusParams = DotQuestionParams &
  DotMaps & { options?: { forceRecompute?: boolean } };

/** Inputs to the scored-status phase (after the early exits). */
type ScoredDotParams = DotQuestionParams &
  DotMaps & {
    selections: Array<SelectedOption | Option>;
    questionHasLiveSessionState: boolean;
    pendingOverrideStatus: DotResolved | undefined;
    previousCached: DotStatus | undefined;
  };

/**
 * Manages dot status computation, selection evaluation, and question
 * status determination for the quiz pagination dots.
 * Extracted from QuizComponent to reduce its size.
 */
@Service()
export class QuizDotStatusService {
  // ── injects ─────────────────────────────────────────────────────
  private persistence = inject(QuizPersistenceService);
  private quizService = inject(QuizService);
  private quizShuffleService = inject(QuizShuffleService);
  private quizStateService = inject(QuizStateService);
  private selectedOptionService = inject(SelectedOptionService);

  // ── properties ──────────────────────────────────────────────────
  // The five collections are private: callers use the intent methods below.
  private dotStatusCache = new Map<number, 'correct' | 'wrong' | 'pending'>();
  private pendingDotStatusOverrides = new Map<number, 'correct' | 'wrong'>();
  private activeDotClickStatus = new Map<number, 'correct' | 'wrong'>();
  private timerExpiredUnanswered = new Set<number>();
  // Durable record of questions whose timer expired (keyed by the same
  // QuizContentComponent display index as timedOutIdxSubject). Unlike
  // timerExpiredUnanswered it is NEVER deleted by updateDotStatus, and unlike
  // timedOutIdxSubject it is NOT reset on navigation — so the heading keeps the
  // FET on revisit for ANY timed-out question. Cleared only on full reset.
  private timedOutFetForced = new Set<number>();

  // ═══════════════════════════════════════════════════════════════
  // STATE MAP HELPERS
  // ═══════════════════════════════════════════════════════════════

  clearAllMaps(): void {
    this.dotStatusCache.clear();
    this.pendingDotStatusOverrides.clear();
    this.activeDotClickStatus.clear();
    this.timerExpiredUnanswered.clear();
    this.timedOutFetForced.clear();
  }

  clearForIndex(index: number): void {
    this.activeDotClickStatus.delete(index);
    this.pendingDotStatusOverrides.delete(index);
    this.dotStatusCache.delete(index);
  }

  // ── intent methods: the ONLY way callers write the five collections ──

  /** A click verdict: active click + pending override + cache, together. */
  recordClickStatus(index: number, status: DotResolved): void {
    this.activeDotClickStatus.set(index, status);
    this.pendingDotStatusOverrides.set(index, status);
    this.dotStatusCache.set(index, status);
  }

  /** Pending-correct override only (the cache is recomputed later). */
  setPendingCorrect(index: number): void {
    this.pendingDotStatusOverrides.set(index, 'correct');
  }

  /** Optimistic all-correct: override + cache, but no active click. */
  setOptimisticCorrect(index: number): void {
    this.pendingDotStatusOverrides.set(index, 'correct');
    this.dotStatusCache.set(index, 'correct');
  }

  /** Precedence: pending override > active click > cache. */
  getSettledStatus(index: number): DotStatus | undefined {
    return (
      this.pendingDotStatusOverrides.get(index) ??
      this.activeDotClickStatus.get(index) ??
      this.dotStatusCache.get(index)
    );
  }

  /** Empties cache, overrides and active clicks (NOT the timer sets). */
  clearStatusMemos(): void {
    this.dotStatusCache.clear();
    this.pendingDotStatusOverrides.clear();
    this.activeDotClickStatus.clear();
  }

  markTimerExpired(index: number): void {
    this.timerExpiredUnanswered.add(index);
  }
  hasTimerExpired(index: number): boolean {
    return this.timerExpiredUnanswered.has(index);
  }

  /** Durable timed-out record (survives navigation; cleared only by clearAllMaps). */
  markTimedOut(index: number): void {
    this.timedOutFetForced.add(index);
  }
  isTimedOut(index: number): boolean {
    return this.timedOutFetForced.has(index);
  }

  // ═══════════════════════════════════════════════════════════════
  // SCORING KEY HELPERS
  // ═══════════════════════════════════════════════════════════════

  getScoringKey(quizId: string, index: number): number {
    const effectiveQuizId =
      quizId ||
      this.quizService.quizId ||
      localStorage.getItem('lastQuizId') ||
      '';
    if (this.quizService.isShuffleEnabled() && effectiveQuizId) {
      const originalIndex = this.quizShuffleService.toOriginalIndex(
        effectiveQuizId,
        index
      );
      if (typeof originalIndex === 'number' && originalIndex >= 0) {
        return originalIndex;
      }
    }
    return index;
  }

  // ═══════════════════════════════════════════════════════════════
  // QUESTION LOOKUP
  // ═══════════════════════════════════════════════════════════════

  getQuestionForIndex(
    index: number,
    questionsArray: QuizQuestion[]
  ): QuizQuestion | null {
    return (
      this.quizService.questions?.[index] ||
      questionsArray?.[index] ||
      this.quizService.activeQuiz?.questions?.[index] ||
      null
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // OPTIMISTIC CORRECT SELECTION
  // ═══════════════════════════════════════════════════════════════

  hasOptimisticCorrectSelection(params: SelectionEvalParams): boolean {
    return hasOptimisticCorrectSelection(
      params.selections,
      this.getQuestionForIndex(params.index, params.questionsArray),
      fallbackOptionsFor(params)
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // SELECTION CORRECTNESS EVALUATION
  // ═══════════════════════════════════════════════════════════════

  evaluateSelectionCorrectness(params: SelectionEvalParams): boolean | null {
    const question = this.getQuestionForIndex(
      params.index,
      params.questionsArray
    );
    return evaluateSelectionOutcome({
      selections: params.selections,
      question,
      fallbackOptions: fallbackOptionsFor(params),
      // The declared type is read from the DISPLAYED question: getQuestionForIndex indexes the CANONICAL array with what is a
      // display index, which is exactly the identity defect fixed in 95a3d3cc. Correctness still flows through the existing
      // lookup; only the type decision is anchored on the displayed question.
      displayedQuestion:
        this.quizService.getDisplayedQuestion?.(params.index) ?? question
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // SELECTION RETRIEVAL
  // ═══════════════════════════════════════════════════════════════

  getSelectionsForQuestion(
    params: Omit<DotQuestionParams, 'quizId'>
  ): SelectedOption[] {
    const { index, questionsArray } = params;
    return resolveSelectionsForQuestion({
      ...params,
      question:
        this.quizService.questions?.[index] ||
        questionsArray?.[index] ||
        this.quizService.activeQuiz?.questions?.[index],
      serviceSelection:
        this.selectedOptionService?.selectedOptionsMap?.get(index),
      quizSelection: this.quizService?.selectedOptionsMap?.get(index) as
        | SelectedOption[]
        | undefined,
      userAnswers: this.quizService?.userAnswers
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // LIVE SESSION STATE CHECK
  // ═══════════════════════════════════════════════════════════════

  private hasLiveSessionStateForQuestion(quizId: string, index: number): boolean {
    const selectedViaService =
      this.selectedOptionService?.selectedOptionsMap?.get(index);
    if (Array.isArray(selectedViaService) && selectedViaService.length > 0) {
      return true;
    }

    const selectedViaQuiz = this.quizService?.selectedOptionsMap?.get(index);
    if (Array.isArray(selectedViaQuiz) && selectedViaQuiz.length > 0) {
      return true;
    }

    const scoringKey = this.getScoringKey(quizId, index);
    const score = this.quizService?.questionCorrectness?.get(scoringKey);
    if (score === true || score === false) return true;

    const answers = this.quizService?.userAnswers?.[index];
    return Array.isArray(answers) && answers.length > 0;
  }

  // ═══════════════════════════════════════════════════════════════
  // QUIZ FRESH CHECK
  // ═══════════════════════════════════════════════════════════════

  private isFreshQuiz(currentQuestionIndex: number): boolean {
    return isQuizFreshAtQuestionOne({
      currentQuestionIndex,
      hasSelectedOptionServiceState:
        (this.selectedOptionService?.selectedOptionsMap?.size ?? 0) > 0 ||
        !!this.selectedOptionService?.hasRefreshBackup ||
        (this.selectedOptionService?.clickConfirmedDotStatus?.size ?? 0) > 0,
      hasQuizServiceSelections:
        (this.quizService?.selectedOptionsMap?.size ?? 0) > 0,
      hasScoredQuestions:
        (this.quizService?.questionCorrectness?.size ?? 0) > 0,
      hasStoredUserAnswers:
        Array.isArray(this.quizService?.userAnswers) &&
        this.quizService.userAnswers.some(
          (answers: unknown) => Array.isArray(answers) && answers.length > 0
        ),
      hasStateServiceActivity:
        (this.quizStateService?._answeredQuestionIndices?.size ?? 0) > 0 ||
        (this.quizStateService?._hasUserInteracted?.size ?? 0) > 0
    });
  }

  /** Apply a decision's writes: the cache (unless skipCache), the persisted status and the pending override. */
  private applyDecision(
    quizId: string,
    index: number,
    d: DotDecision,
    dotStatusCache: Map<number, DotStatus>,
    pendingDotStatusOverrides?: Map<number, DotResolved>
  ): DotStatus {
    if (d.persist) {
      this.persistence.setPersistedDotStatus(quizId, index, d.status as DotResolved);
    }
    if (d.pendingOverride) pendingDotStatusOverrides?.set(index, d.pendingOverride);
    if (!d.skipCache) dotStatusCache.set(index, d.status);
    return d.status;
  }

  // ═══════════════════════════════════════════════════════════════
  // GET QUESTION STATUS (core dot status computation)
  // ═══════════════════════════════════════════════════════════════

  getQuestionStatusSimple(
    params: DotQuestionParams & { options?: { forceRecompute?: boolean } }
  ): DotStatus {
    return this.getQuestionStatus({
      ...params,
      dotStatusCache: this.dotStatusCache,
      pendingDotStatusOverrides: this.pendingDotStatusOverrides,
      activeDotClickStatus: this.activeDotClickStatus
    });
  }

  getDotClassSimple(params: DotQuestionParams): string {
    return this.getDotClass({
      ...params,
      dotStatusCache: this.dotStatusCache,
      pendingDotStatusOverrides: this.pendingDotStatusOverrides,
      activeDotClickStatus: this.activeDotClickStatus,
      timerExpiredUnanswered: this.timerExpiredUnanswered
    });
  }

  private getQuestionStatus(params: GetQuestionStatusParams): DotStatus {
    const {
      index,
      quizId,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion,
      questionsArray,
      dotStatusCache,
      pendingDotStatusOverrides,
      activeDotClickStatus
    } = params;
    const forceRecompute = !!params.options?.forceRecompute;

    // Refresh-restore short-circuit + fresh-at-Q1 reset.
    const early = decideRefreshOrFresh({
      clickConfirmed:
        this.selectedOptionService.clickConfirmedDotStatus.get(index),
      hasPendingOverride: pendingDotStatusOverrides.has(index),
      hasActiveClick: activeDotClickStatus.has(index),
      isFresh: () => this.isFreshQuiz(currentQuestionIndex)
    });
    if (early) return this.applyDecision(quizId, index, early, dotStatusCache);

    const {
      pendingOverrideStatus,
      previousCached,
      hasCachedStatus,
      selections,
      questionHasLiveSessionState
    } = this.deriveDotState(params);
    const isCurrent = index === currentQuestionIndex;

    const shortCircuit = decideCachedShortCircuit({
      hasCachedStatus,
      cached: dotStatusCache.get(index),
      isCurrent,
      forceRecompute,
      questionHasLiveSessionState,
      selectionCount: selections.length
    });
    if (shortCircuit) {
      return this.applyDecision(quizId, index, shortCircuit, dotStatusCache);
    }

    const earlyCorrect = decideEarlyAuthoritativeNonCurrent({
      isCurrent,
      scoredValue: this.quizService.questionCorrectness.get(
        this.getScoringKey(quizId, index)
      )
    });
    if (earlyCorrect) {
      return this.applyDecision(quizId, index, earlyCorrect, dotStatusCache);
    }

    if (isCurrent && !questionHasLiveSessionState && selections.length === 0) {
      return this.applyDecision(
        quizId,
        index,
        decideCurrentNoSelection({
          previousCached,
          persisted: () => this.persistence.getPersistedDotStatus(quizId, index),
          clickConfirmed:
            this.selectedOptionService.clickConfirmedDotStatus.get(index),
          sessionConfirmed: () => this.persistence.readConfirmedDotStatus(index),
          earnedVerdict: () => this.dotFromEarnedVerdict(quizId, index)
        }),
        dotStatusCache
      );
    }

    return this.resolveScoredDotStatus({
      index,
      quizId,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion,
      questionsArray,
      selections,
      questionHasLiveSessionState,
      pendingOverrideStatus,
      previousCached,
      dotStatusCache,
      pendingDotStatusOverrides,
      activeDotClickStatus
    });
  }

  /** Per-question derived state used by the cached/no-selection/scored phases. Extracted verbatim. */
  private deriveDotState(p: GetQuestionStatusParams): {
    pendingOverrideStatus: DotResolved | undefined;
    previousCached: DotStatus | undefined;
    hasCachedStatus: boolean;
    selections: Array<SelectedOption | Option>;
    questionHasLiveSessionState: boolean;
  } {
    const {
      index,
      quizId,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion,
      questionsArray,
      dotStatusCache,
      pendingDotStatusOverrides
    } = p;
    const selectionParams = {
      index,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion,
      questionsArray
    };
    return {
      pendingOverrideStatus: pendingDotStatusOverrides.get(index),
      previousCached: dotStatusCache.get(index),
      hasCachedStatus: dotStatusCache.has(index),
      selections: this.getSelectionsForQuestion(selectionParams),
      questionHasLiveSessionState: this.hasLiveSessionStateForQuestion(
        quizId,
        index
      )
    };
  }

  /**
   * Build the scoring/evaluation context, then run the decision branches in
   * order: overrides -> selection-based -> authoritative/eval fallbacks.
   * Extracted verbatim.
   */
  private resolveScoredDotStatus(p: ScoredDotParams): DotStatus {
    return this.applyDecision(
      p.quizId,
      p.index,
      decideScoredDot(this.buildScoredDotFacts(p)),
      p.dotStatusCache,
      p.pendingDotStatusOverrides
    );
  }

  /** Compute the scoring/evaluation context for the decision branches. Extracted verbatim. */
  private buildScoredDotFacts(p: ScoredDotParams): ScoredDotFacts {
    const { index, quizId, selections } = p;
    const scoredValue = this.quizService.questionCorrectness.get(
      this.getScoringKey(quizId, index)
    );
    const evalParams = {
      index,
      selections,
      currentQuestionIndex: p.currentQuestionIndex,
      optionsToDisplay: p.optionsToDisplay,
      currentQuestion: p.currentQuestion,
      questionsArray: p.questionsArray
    };
    const evaluatedStatus =
      selections.length > 0
        ? this.evaluateSelectionCorrectness(evalParams)
        : null;
    return {
      index,
      currentQuestionIndex: p.currentQuestionIndex,
      selectionCount: selections.length,
      questionHasLiveSessionState: p.questionHasLiveSessionState,
      pendingOverrideStatus: p.pendingOverrideStatus,
      activeClickStatus: p.activeDotClickStatus.get(index),
      previousCached: p.previousCached,
      hasScoredState: scoredValue === true || scoredValue === false,
      hasAuthoritativeCorrectState: scoredValue === true,
      scoredValue,
      evaluatedStatus,
      hasOptimisticCorrectSelection:
        selections.length > 0 &&
        this.hasOptimisticCorrectSelection(evalParams),
      localStatus: this.persistence.getPersistedDotStatus(quizId, index),
      isLiveMultiAnswerQuestion: this.computeIsLiveMultiAnswer(p),
      clickConfirmed: this.selectedOptionService.clickConfirmedDotStatus.get(index),
      lastClickedCorrect:
        this.selectedOptionService.lastClickedCorrectByQuestion.get(index),
      sessionConfirmed: () => this.persistence.readConfirmedDotStatus(index),
      earnedVerdict: () => this.dotFromEarnedVerdict(quizId, index)
    };
  }

  /** Is this the live (current, interacted) multi-answer question? Extracted verbatim. */
  private computeIsLiveMultiAnswer(p: ScoredDotParams): boolean {
    const {
      index,
      currentQuestionIndex,
      questionsArray,
      selections,
      questionHasLiveSessionState
    } = p;
    const question = this.getQuestionForIndex(index, questionsArray);
    const fallbackOptions = fallbackOptionsFor(p);
    const resolvedCorrectOptionCount = getResolvedCorrectOptionEntries(
      question,
      fallbackOptions
    ).length;
    // DECLARED TYPE WINS — same OR-promotion defect as evaluateSelectionCorrectness.
    return (
      index === currentQuestionIndex &&
      (questionHasLiveSessionState || selections.length > 0) &&
      resolveIsMultiAnswer(
        this.quizService.getDisplayedQuestion?.(index) ?? question,
        resolvedCorrectOptionCount > 1
      )
    );
  }

  /** Recompute one dot from scratch (the timer-expired mark is cleared first) and cache it. */
  refreshDotStatus(
    index: number,
    params: Omit<DotQuestionParams, 'index'>
  ): void {
    this.timerExpiredUnanswered.delete(index);
    const status = this.getQuestionStatusSimple({
      index,
      ...params,
      options: { forceRecompute: true }
    });
    this.dotStatusCache.set(
      index,
      reconcileWithConfirmed(
        status,
        this.selectedOptionService.clickConfirmedDotStatus.get(index)
      )
    );
  }

  /** True only when this question's countdown ran out with no answer committed (not the generic unanswered 'pending'). */
  isDotTimedOut(quizId: string, index: number): boolean {
    return this.hasTimerExpired(index) || this.isExpiredUnanswered(quizId, index);
  }

  /** Forget everything remembered about a dot before its question is opened again from the pagination dots. */
  resetDotForNavigation(quizId: string, index: number): void {
    this.clearForIndex(index);
    this.selectedOptionService.lastClickedCorrectByQuestion.clear();
    this.persistence.clearPersistedDotStatus(quizId, index);
    this.selectedOptionService.resetLocksForQuestion(index);
  }

  /** The dot status the AUTHORIZED verdict gives a question (TODO #80/#81); read-only. See dot-earned-verdict.ts. */
  dotFromEarnedVerdict(quizId: string, index: number): DotResolved | null {
    return earnedDotStatus(quizId, this.displayedQuestionText(index));
  }

  /** Did this question EXPIRE with no answer, per the durable earned verdict (TODO #81)? Read-only. */
  isExpiredUnanswered(quizId: string, index: number): boolean {
    return isEarnedExpiredUnanswered(quizId, this.displayedQuestionText(index));
  }

  private displayedQuestionText(index: number): string | undefined {
    try {
      return (
        this.quizService?.getQuestionsInDisplayOrder?.()?.[index]
          ?.questionText ?? this.quizService?.questions?.[index]?.questionText
      );
    } catch {
      return undefined;
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // GET DOT CLASS
  // ═══════════════════════════════════════════════════════════════

  getDotClass(
    params: DotQuestionParams &
      DotMaps & { timerExpiredUnanswered: Set<number> }
  ): string {
    const {
      index,
      quizId,
      currentQuestionIndex,
      dotStatusCache,
      pendingDotStatusOverrides,
      activeDotClickStatus,
      timerExpiredUnanswered
    } = params;

    if (index === currentQuestionIndex) {
      return currentDotClass({
        lastClickedCorrect:
          this.selectedOptionService.lastClickedCorrectByQuestion.get(index),
        activeClick: activeDotClickStatus.get(index),
        pendingOverride: pendingDotStatusOverrides.get(index),
        hasInteracted: this.quizStateService.hasUserInteracted(index),
        clickConfirmed:
          this.selectedOptionService.clickConfirmedDotStatus.get(index),
        earnedVerdict: () => this.dotFromEarnedVerdict(quizId, index),
        timerExpired: timerExpiredUnanswered.has(index),
        cached: dotStatusCache.get(index),
        persisted: () => this.persistence.getPersistedDotStatus(quizId, index)
      });
    }

    // Non-current question
    const outcome = nonCurrentDotClass({
      timerExpired: timerExpiredUnanswered.has(index),
      scoredCorrect: this.quizService.questionCorrectness.get(
        this.getScoringKey(quizId, index)
      ),
      persisted: this.persistence.getPersistedDotStatus(quizId, index),
      clickConfirmed:
        this.selectedOptionService.clickConfirmedDotStatus.get(index),
      sessionConfirmed: this.persistence.readConfirmedDotStatus(index)
    });
    if (outcome) {
      if (outcome.adoptConfirmed) {
        this.selectedOptionService.clickConfirmedDotStatus.set(
          index,
          outcome.adoptConfirmed
        );
      }
      return outcome.cls;
    }

    // 5. Fallback
    return this.getQuestionStatus({ ...params, options: undefined });
  }
}
