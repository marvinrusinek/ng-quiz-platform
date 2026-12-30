import type { QuizAnswerEvaluationService } from '@features/topic-quiz/session/data/quiz-answer-evaluation.service';
import type { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import type { ExplanationTextService } from '@features/topic-quiz/session/services/explanation/explanation-text.service';
import type { FeedbackService } from '@features/topic-quiz/session/services/feedback/feedback.service';
import type { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import type { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import type { OptionService } from '@features/topic-quiz/session/options/view/option.service';
import type { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import type { OptionLockStateService } from '@features/topic-quiz/session/state/option-lock-state.service';
import type { OptionBindingFactoryService } from '../option-binding-factory.service';
import type { OptionClickHandlerService } from '../option-click-handler.service';
import type { QuestionResolutionService } from '../question-resolution.service';

/** The services SharedOptionBindingService owns, handed to the extracted binding functions (each function types only the ones it uses). */
export interface BindingServices {
  clickHandler: OptionClickHandlerService;
  answerEvaluation: QuizAnswerEvaluationService;
  explanationTextService: ExplanationTextService;
  feedbackService: FeedbackService;
  optionBindingFactory: OptionBindingFactoryService;
  optionService: OptionService;
  questionResolution: QuestionResolutionService;
  quizService: QuizService;
  selectedOptionService: SelectedOptionService;
  lockState: OptionLockStateService;
  selectionMessageService: SelectionMessageService;
  verdicts: QuestionVerdictService;
}
