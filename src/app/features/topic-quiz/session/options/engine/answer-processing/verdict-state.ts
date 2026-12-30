import type { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import type { AnswerProcessingHost } from './answer-processing-host';

/**
 * The verdict state of the question the host is showing, or null when there is no quiz id or question text, or the lookup throws. Shared by click processing and
 * auto-reveal, which both ask it.
 */
export function verdictStateForHost(verdicts: QuestionVerdictService, quizId: string | undefined, comp: AnswerProcessingHost): QuestionVerdictState | null {
  try {
    const questionText = comp?.currentQuestion?.()?.questionText as string | undefined;
    if (!quizId || !questionText) return null;
    return verdicts.verdictFor(quizId, questionText);
  } catch {
    return null;
  }
}
