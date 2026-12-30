import type { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';
import type { OptionService } from '@features/topic-quiz/session/options/view/option.service';
import type { QuestionResolutionService } from '@features/topic-quiz/session/options/engine/question-resolution.service';
import type { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import type { QuestionResolutionStateService } from '@features/topic-quiz/session/state/question-resolution-state.service';
import type { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import type { FeedbackPolicyService } from '@core/feedback/feedback-policy.service';
import type { OptionItemTimerStateService } from '@features/topic-quiz/session/options/view/option-item-timer-state.service';
import type { TopicQuizTypeRegistry } from '@features/topic-quiz/session/services/api/topic-quiz-type-registry.service';
import type { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';

import {
  hasAuthorizedCorrectSelection as hasAuthCorrectSelection,
  currentOptionCorrectness as optCorrectness,
  isCurrentOptionCorrect as isOptCorrect,
  isTimeoutRevealAuthorized
} from './option-item-correctness';

/** Everything an option item READS from the rest of the app (the services it used to inject one by one). */
export interface OptionItemPorts {
  feedbackPolicy: FeedbackPolicyService;
  optionService: OptionService;
  questionResolution: QuestionResolutionService;
  quizService: QuizService;
  resolutionState: QuestionResolutionStateService;
  selectedOptionService: SelectedOptionService;
  timerState: OptionItemTimerStateService;
  typeRegistry: TopicQuizTypeRegistry;
  verdicts: QuestionVerdictService;
}

/**
 * The per-instance state of ONE option item. It is owned by the component and handed to every facts snapshot BY REFERENCE, never copied: a decision can change it
 * mid-cascade (`shouldHighlightOption` marks the item selected), and the rest of the cascade must see that.
 */
export interface OptionItemState {
  wasSelected: boolean;
  userHasClicked: boolean;
  wasTimerExpired: boolean;
  directTimerExpired: boolean;
  directTimerExpiredForIndex: number;
  lastQuestionIndex: number;
}

/** The component inputs the decisions depend on, read once when the snapshot is made (they cannot change during one decision). */
export interface OptionItemInputs {
  binding: OptionBindings;
  type: 'single' | 'multiple';
  /** The `currentQuestionIndex` INPUT (the question this item was rendered for). */
  currentQuestionIndex: number;
}

/** The decisions that stay in the component (selection, highlight and disabled state), reachable from the cascades. */
export interface OptionItemRetained {
  shouldHighlightOption(): boolean;
  isDisabled(): boolean;
  isSelectedForCurrentQuestion(): boolean;
}

/**
 * One option item's FACTS for one decision pass: the inputs, the live per-instance state, and the questions every presentation decision asks (which question am I on,
 * has the timer expired, is the option stamped, is it correct, is the timeout reveal authorised).
 *
 * It is built fresh for every decision (the component builds one per template binding) and holds NO cache across calls: every answer is read from the services at the
 * moment it is asked, exactly as the component used to, so there is no stale value and no duplicated state. The decision code reads it with the same member names the
 * component had (`v.binding()`, `v.quizService`, `v.isTimerStamped()` ...), which is what keeps the move of the cascades mechanical.
 */
export class OptionItemFacts {
  constructor(
    private readonly ports: OptionItemPorts,
    private readonly inputs: OptionItemInputs,
    readonly state: OptionItemState,
    private readonly retained: OptionItemRetained
  ) {}

  // ── the ports, under their own names ─────────────────────────────────────────────────────────
  get feedbackPolicy(): FeedbackPolicyService { return this.ports.feedbackPolicy; }
  get optionService(): OptionService { return this.ports.optionService; }
  get questionResolution(): QuestionResolutionService { return this.ports.questionResolution; }
  get quizService(): QuizService { return this.ports.quizService; }
  get resolutionState(): QuestionResolutionStateService { return this.ports.resolutionState; }
  get selectedOptionService(): SelectedOptionService { return this.ports.selectedOptionService; }
  get timerState(): OptionItemTimerStateService { return this.ports.timerState; }
  get typeRegistry(): TopicQuizTypeRegistry { return this.ports.typeRegistry; }
  get verdicts(): QuestionVerdictService { return this.ports.verdicts; }

  // ── the inputs ───────────────────────────────────────────────────────────────────────────────
  binding(): OptionBindings { return this.inputs.binding; }
  type(): 'single' | 'multiple' { return this.inputs.type; }
  currentQuestionIndex(): number { return this.inputs.currentQuestionIndex; }

  // ── the decisions that stay in the component ─────────────────────────────────────────────────
  shouldHighlightOption(): boolean { return this.retained.shouldHighlightOption(); }
  isDisabled(): boolean { return this.retained.isDisabled(); }
  isSelectedForCurrentQuestion(): boolean { return this.retained.isSelectedForCurrentQuestion(); }

  // ── which question am I on ───────────────────────────────────────────────────────────────────
  /** The live question (the quiz service's current index wins over the rendered-for input). It was written out in about a dozen places. */
  activeQuestionIndex(): number {
    return this.ports.quizService.currentQuestionIndex ?? this.inputs.currentQuestionIndex;
  }

  /** The canonical resolution of the active index (input first; service fallback; 0 when neither resolves). */
  resolveQuestionIndex(): number {
    return this.ports.quizService.resolveActiveQuestionIndex(this.inputs.currentQuestionIndex);
  }

  questionTextAt(qIdx: number): string | undefined {
    return (
      (this.ports.quizService as any)?.getQuestionsInDisplayOrder?.()?.[qIdx]?.questionText ??
      (this.ports.quizService as any)?.questions?.[qIdx]?.questionText
    );
  }

  // ── the timer ────────────────────────────────────────────────────────────────────────────────
  isTimerExpiredForThisQuestion(): boolean {
    return this.ports.timerState.isExpiredForQuestion(this.inputs.currentQuestionIndex, this.state.directTimerExpired, this.state.directTimerExpiredForIndex);
  }

  isTimerStamped(): boolean {
    return this.ports.timerState.isStamped(this.inputs.binding, this.inputs.currentQuestionIndex);
  }

  isStampedCorrect(): boolean {
    return this.ports.timerState.isStampedCorrect(this.inputs.binding, this.inputs.currentQuestionIndex);
  }

  isTimeoutRevealAuthorized(): boolean {
    return isTimeoutRevealAuthorized(this.ports.quizService, this.activeQuestionIndex(), this.ports.verdicts);
  }

  /** After a timer expiry, show the correct option as correct, but only when the reveal is authorised by the verdict. */
  shouldShowCorrectOnTimeout(): boolean {
    if (!this.isTimerExpiredForThisQuestion()) return false;
    if (!this.isTimeoutRevealAuthorized()) return false;
    return this.isCurrentOptionCorrect();
  }

  // ── correctness ──────────────────────────────────────────────────────────────────────────────
  /**
   * Tri-state correctness for the PAINTING decisions. `undefined` while nothing is authorised; only an explicit `false` may paint red;
   * `isCurrentOptionCorrect()` is the two-state view for the callers that only ever ask "green or not".
   */
  currentOptionCorrectness(): boolean | undefined {
    return optCorrectness(this.inputs.binding, this.ports.quizService, this.activeQuestionIndex(), this.ports.verdicts);
  }

  /** The verdict service is the correctness authority; the helper falls back to the local bank only for paths not yet migrated (see STAGE 9D). */
  isCurrentOptionCorrect(): boolean {
    return isOptCorrect(this.inputs.binding, this.ports.quizService, this.activeQuestionIndex(), this.ports.verdicts);
  }

  hasAuthorizedCorrectSelection(qIdx: number): boolean {
    return hasAuthCorrectSelection(this.ports.quizService, qIdx, this.ports.verdicts);
  }
}
