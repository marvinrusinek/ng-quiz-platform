import type { FeedbackProps, Option, QuizQuestion } from '@shared/models';
import type { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';

/**
 * The part of SharedOptionComponent that click processing reads and writes. It replaces the untyped `comp: any` the service used to take, so the dependency is
 * stated: these members and nothing else.
 */
export interface AnswerProcessingHost {
  /** The bindings the template renders (a signal; the service reads it and replaces it). */
  readonly optionBindings: { (): OptionBindings[]; set(next: OptionBindings[]): void };
  readonly currentQuestion: () => QuizQuestion | null;
  /** The quiz id input (a signal in the component). */
  readonly quizId?: () => string | undefined;
  optionsToDisplay: Option[];
  getQuestionAtDisplayIndex?(displayIdx: number): QuizQuestion | null;

  /** Disabled option indices per question; persists across binding recreation. */
  disabledOptionsPerQuestion: Map<number, Set<number>>;
  _multiSelectByQuestion: Map<number, Set<number>>;
  /** The inline-feedback tracker, set at the end of a click. */
  _feedbackDisplay: { idx: number; optionId?: number | null; config: FeedbackProps } | null;

  readonly showFeedback: { set(value: boolean): void };
  readonly showExplanationChange: { emit(value: boolean): void };
  emitExplanation(questionIndex: number, skipGuard?: boolean): void;
  readonly cdRef: { markForCheck(): void; detectChanges(): void };
}
