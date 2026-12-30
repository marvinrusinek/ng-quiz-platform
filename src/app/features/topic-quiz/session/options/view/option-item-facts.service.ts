import { Service, inject } from '@angular/core';

import { FeedbackPolicyService } from '@core/feedback/feedback-policy.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import {
  OptionItemFacts,
  type OptionItemInputs,
  type OptionItemPorts,
  type OptionItemRetained,
  type OptionItemState
} from '@features/topic-quiz/session/components/question/answer/shared-option-component/option-item/helpers/option-item-facts';
import { QuestionResolutionService } from '@features/topic-quiz/session/options/engine/question-resolution.service';
import { OptionItemTimerStateService } from '@features/topic-quiz/session/options/view/option-item-timer-state.service';
import { OptionService } from '@features/topic-quiz/session/options/view/option.service';
import { TopicQuizTypeRegistry } from '@features/topic-quiz/session/services/api/topic-quiz-type-registry.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import { QuestionResolutionStateService } from '@features/topic-quiz/session/state/question-resolution-state.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';

/**
 * Supplies the services an option item READS from, and makes its facts snapshot. It holds no state of its own and caches nothing: `create` returns a new, short-lived
 * OptionItemFacts for one decision pass.
 */
@Service()
export class OptionItemFactsService {
  readonly ports: OptionItemPorts = {
    feedbackPolicy: inject(FeedbackPolicyService),
    optionService: inject(OptionService),
    questionResolution: inject(QuestionResolutionService),
    quizService: inject(QuizService),
    resolutionState: inject(QuestionResolutionStateService),
    selectedOptionService: inject(SelectedOptionService),
    timerState: inject(OptionItemTimerStateService),
    typeRegistry: inject(TopicQuizTypeRegistry),
    verdicts: inject(QuestionVerdictService)
  };

  create(inputs: OptionItemInputs, state: OptionItemState, retained: OptionItemRetained): OptionItemFacts {
    return new OptionItemFacts(this.ports, inputs, state, retained);
  }
}
