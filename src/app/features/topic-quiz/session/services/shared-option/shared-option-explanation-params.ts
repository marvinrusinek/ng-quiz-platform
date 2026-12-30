import type { Option, QuizQuestion } from '@shared/models';
import type { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';

/** The component members the explanation-emit parameters are read from. */
export interface ExplanationEmitHost {
  getActiveQuestionIndex(): number;
  currentQuestion(): QuizQuestion | null;
  quizId(): string | null | undefined;
  optionBindings(): OptionBindings[];
  optionsToDisplay: Option[];
  readonly isMultiMode: boolean;
  getQuestionAtDisplayIndex(idx: number): QuizQuestion | null;
}

/**
 * The question state SharedOptionExplanationService.resolveAndEmitExplanation needs, read from the component at the moment of the call. Moved out of
 * SharedOptionOrchestratorService unchanged (the quiz id defaults to ''): the existing explanation service stays the only emitter.
 */
export function explanationEmitParams(host: ExplanationEmitHost, questionIndex: number) {
  return {
    questionIndex,
    activeQuestionIndex: host.getActiveQuestionIndex(),
    currentQuestion: host.currentQuestion(),
    quizId: host.quizId() ?? '',
    optionBindings: host.optionBindings(),
    optionsToDisplay: host.optionsToDisplay,
    isMultiMode: host.isMultiMode,
    getQuestionAtDisplayIndex: (idx: number) => host.getQuestionAtDisplayIndex(idx)
  };
}
