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
import { resolveSelectionsForQuestion } from './dot-selection-retrieval';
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
import { DotDecision, decideScoredDot } from './dot-scored-evaluation';
import { resolveIsMultiAnswer } from '@shared/utils/question-type-authority';


/** Threaded context for the scored-status decision branches of getQuestionStatus. */
interface ScoredDotCtx {
  index: number;
  quizId: string;
  currentQuestionIndex: number;
  dotStatusCache: Map<number, DotStatus>;
  pendingDotStatusOverrides: Map<number, DotResolved>;
  pendingOverrideStatus: DotResolved | undefined;
  previousCached: DotStatus | undefined;
  selections: Array<SelectedOption | Option>;
  questionHasLiveSessionState: boolean;
  scoringKey: any;
  hasScoredState: boolean;
  hasAuthoritativeCorrectState: boolean;
  evaluatedStatus: boolean | null;
  hasOptimisticCorrectSelection: boolean;
  localStatus: DotResolved | null;
  isLiveMultiAnswerQuestion: boolean;
  activeClickStatus: DotResolved | undefined;
}

/** Public input shape for getQuestionStatus. */
interface GetQuestionStatusParams {
  index: number;
  quizId: string;
  currentQuestionIndex: number;
  optionsToDisplay: Option[];
  currentQuestion: QuizQuestion | null;
  questionsArray: QuizQuestion[];
  dotStatusCache: Map<number, DotStatus>;
  pendingDotStatusOverrides: Map<number, DotResolved>;
  activeDotClickStatus: Map<number, DotResolved>;
  options?: { forceRecompute?: boolean };
}

/** Inputs to the scored-status phase (after the early exits). */
interface ScoredDotParams {
  index: number;
  quizId: string;
  currentQuestionIndex: number;
  optionsToDisplay: Option[];
  currentQuestion: QuizQuestion | null;
  questionsArray: QuizQuestion[];
  selections: Array<SelectedOption | Option>;
  questionHasLiveSessionState: boolean;
  pendingOverrideStatus: DotResolved | undefined;
  previousCached: DotStatus | undefined;
  dotStatusCache: Map<number, DotStatus>;
  pendingDotStatusOverrides: Map<number, DotResolved>;
  activeDotClickStatus: Map<number, DotResolved>;
}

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

  setCachedStatus(index: number, status: DotStatus): void {
    this.dotStatusCache.set(index, status);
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
  clearTimerExpired(index: number): void {
    this.timerExpiredUnanswered.delete(index);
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
  // SELECTION MATCHING
  // ═══════════════════════════════════════════════════════════════

  // ═══════════════════════════════════════════════════════════════
  // CORRECT OPTION RESOLUTION
  // ═══════════════════════════════════════════════════════════════

  // ═══════════════════════════════════════════════════════════════
  // OPTIMISTIC CORRECT SELECTION
  // ═══════════════════════════════════════════════════════════════

  hasOptimisticCorrectSelection(params: {
    index: number;
    selections: SelectedOption[];
    currentQuestionIndex: number;
    optionsToDisplay: Option[];
    currentQuestion: QuizQuestion | null;
    questionsArray: QuizQuestion[];
  }): boolean {
    const {
      index,
      selections,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion,
      questionsArray
    } = params;
    return hasOptimisticCorrectSelection(
      selections,
      this.getQuestionForIndex(index, questionsArray),
      this.getFallbackOptions(
        index,
        currentQuestionIndex,
        optionsToDisplay,
        currentQuestion
      )
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // SELECTION CORRECTNESS EVALUATION
  // ═══════════════════════════════════════════════════════════════

  evaluateSelectionCorrectness(params: {
    index: number;
    selections: SelectedOption[];
    currentQuestionIndex: number;
    optionsToDisplay: Option[];
    currentQuestion: QuizQuestion | null;
    questionsArray: QuizQuestion[];
  }): boolean | null {
    const {
      index,
      selections,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion,
      questionsArray
    } = params;
    const question = this.getQuestionForIndex(index, questionsArray);
    return evaluateSelectionOutcome({
      selections,
      question,
      fallbackOptions: this.getFallbackOptions(
        index,
        currentQuestionIndex,
        optionsToDisplay,
        currentQuestion
      ),
      // The declared type is read from the DISPLAYED question: getQuestionForIndex indexes the CANONICAL array with what is a
      // display index, which is exactly the identity defect fixed in 95a3d3cc. Correctness still flows through the existing
      // lookup; only the type decision is anchored on the displayed question.
      displayedQuestion: this.quizService.getDisplayedQuestion?.(index) ?? question
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // SELECTION RETRIEVAL
  // ═══════════════════════════════════════════════════════════════

  getSelectionsForQuestion(params: {
    index: number;
    currentQuestionIndex: number;
    optionsToDisplay: Option[];
    currentQuestion: QuizQuestion | null;
    questionsArray: QuizQuestion[];
  }): SelectedOption[] {
    const {
      index,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion,
      questionsArray
    } = params;
    return resolveSelectionsForQuestion({
      index,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion,
      question:
        this.quizService.questions?.[index] ||
        questionsArray?.[index] ||
        this.quizService.activeQuiz?.questions?.[index],
      serviceSelection: this.selectedOptionService?.selectedOptionsMap?.get(index),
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

  getQuestionStatusSimple(params: {
    index: number;
    quizId: string;
    currentQuestionIndex: number;
    optionsToDisplay: Option[];
    currentQuestion: QuizQuestion | null;
    questionsArray: QuizQuestion[];
    options?: { forceRecompute?: boolean };
  }): 'correct' | 'wrong' | 'pending' {
    return this.getQuestionStatus({
      ...params,
      dotStatusCache: this.dotStatusCache,
      pendingDotStatusOverrides: this.pendingDotStatusOverrides,
      activeDotClickStatus: this.activeDotClickStatus
    });
  }

  getDotClassSimple(params: {
    index: number;
    quizId: string;
    currentQuestionIndex: number;
    optionsToDisplay: Option[];
    currentQuestion: QuizQuestion | null;
    questionsArray: QuizQuestion[];
  }): string {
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
    const ctx = this.buildScoredDotCtx(p);
    const decision = decideScoredDot({
      index: ctx.index,
      currentQuestionIndex: ctx.currentQuestionIndex,
      selectionCount: ctx.selections.length,
      questionHasLiveSessionState: ctx.questionHasLiveSessionState,
      pendingOverrideStatus: ctx.pendingOverrideStatus,
      activeClickStatus: ctx.activeClickStatus,
      previousCached: ctx.previousCached,
      hasScoredState: ctx.hasScoredState,
      hasAuthoritativeCorrectState: ctx.hasAuthoritativeCorrectState,
      scoredValue: this.quizService.questionCorrectness.get(ctx.scoringKey),
      evaluatedStatus: ctx.evaluatedStatus,
      hasOptimisticCorrectSelection: ctx.hasOptimisticCorrectSelection,
      localStatus: ctx.localStatus,
      isLiveMultiAnswerQuestion: ctx.isLiveMultiAnswerQuestion,
      clickConfirmed: this.selectedOptionService.clickConfirmedDotStatus.get(
        ctx.index
      ),
      lastClickedCorrect:
        this.selectedOptionService.lastClickedCorrectByQuestion.get(ctx.index),
      sessionConfirmed: () =>
        this.persistence.readConfirmedDotStatus(ctx.index),
      earnedVerdict: () => this.dotFromEarnedVerdict(ctx.quizId, ctx.index)
    });
    return this.applyDecision(
      ctx.quizId,
      ctx.index,
      decision,
      ctx.dotStatusCache,
      ctx.pendingDotStatusOverrides
    );
  }

  /** Compute the scoring/evaluation context for the decision branches. Extracted verbatim. */
  private buildScoredDotCtx(p: ScoredDotParams): ScoredDotCtx {
    const {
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
    } = p;

    const { scoringKey, hasScoredState, hasAuthoritativeCorrectState } =
      this.getScoredStateFlags(quizId, index);

    const evalParams = {
      index,
      selections,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion,
      questionsArray
    };
    const evaluatedStatus =
      selections.length > 0
        ? this.evaluateSelectionCorrectness(evalParams)
        : null;
    const hasOptimisticCorrectSelection =
      selections.length > 0 &&
      this.hasOptimisticCorrectSelection({ ...evalParams, selections });

    const localStatus = this.persistence.getPersistedDotStatus(quizId, index);
    const isLiveMultiAnswerQuestion = this.computeIsLiveMultiAnswer(p);
    const activeClickStatus = activeDotClickStatus.get(index);

    return {
      index,
      quizId,
      currentQuestionIndex,
      dotStatusCache,
      pendingDotStatusOverrides,
      pendingOverrideStatus,
      previousCached,
      selections,
      questionHasLiveSessionState,
      scoringKey,
      hasScoredState,
      hasAuthoritativeCorrectState,
      evaluatedStatus,
      hasOptimisticCorrectSelection,
      localStatus,
      isLiveMultiAnswerQuestion,
      activeClickStatus
    };
  }

  /** Scoring flags from questionCorrectness for this index. Extracted verbatim. */
  private getScoredStateFlags(
    quizId: string,
    index: number
  ): {
    scoringKey: any;
    hasScoredState: boolean;
    hasAuthoritativeCorrectState: boolean;
  } {
    const scoringKey = this.getScoringKey(quizId, index);
    const persistedScoredValues = [
      this.quizService.questionCorrectness.get(scoringKey)
    ].filter((value): value is boolean => value === true || value === false);
    return {
      scoringKey,
      hasScoredState: persistedScoredValues.length > 0,
      hasAuthoritativeCorrectState: persistedScoredValues.includes(true)
    };
  }

  /** Is this the live (current, interacted) multi-answer question? Extracted verbatim. */
  private computeIsLiveMultiAnswer(p: ScoredDotParams): boolean {
    const {
      index,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion,
      questionsArray,
      selections,
      questionHasLiveSessionState
    } = p;
    const question = this.getQuestionForIndex(index, questionsArray);
    const fallbackOptions = this.getFallbackOptions(
      index,
      currentQuestionIndex,
      optionsToDisplay,
      currentQuestion
    );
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
    params: Parameters<QuizDotStatusService['getQuestionStatusSimple']>[0] extends infer P ? Omit<P & object, 'index' | 'options'> : never
  ): void {
    this.clearTimerExpired(index);
    const status = this.getQuestionStatusSimple({
      index,
      ...params,
      options: { forceRecompute: true }
    });
    this.setCachedStatus(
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

  getDotClass(params: {
    index: number;
    quizId: string;
    currentQuestionIndex: number;
    optionsToDisplay: Option[];
    currentQuestion: QuizQuestion | null;
    questionsArray: QuizQuestion[];
    dotStatusCache: Map<number, 'correct' | 'wrong' | 'pending'>;
    pendingDotStatusOverrides: Map<number, 'correct' | 'wrong'>;
    activeDotClickStatus: Map<number, 'correct' | 'wrong'>;
    timerExpiredUnanswered: Set<number>;
  }): string {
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

  // ═══════════════════════════════════════════════════════════════
  // PROGRESS COMPUTATION
  // ═══════════════════════════════════════════════════════════════

  computeTotalCount(
    totalQuestions: number,
    serviceQuestionsLength: number,
    quizQuestionsLength: number
  ): number {
    if (totalQuestions > 0) return totalQuestions;
    if (serviceQuestionsLength > 0) return serviceQuestionsLength;
    return quizQuestionsLength;
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE HELPERS
  // ═══════════════════════════════════════════════════════════════

  private getFallbackOptions(
    index: number,
    currentQuestionIndex: number,
    optionsToDisplay: Option[],
    currentQuestion: QuizQuestion | null
  ): Option[] {
    return index === currentQuestionIndex
      ? Array.isArray(optionsToDisplay) && optionsToDisplay.length > 0
        ? optionsToDisplay
        : Array.isArray(currentQuestion?.options)
          ? (currentQuestion!.options as Option[])
          : []
      : [];
  }
}
