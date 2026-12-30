import { of } from 'rxjs';

import { QqcNavigationHandlerService } from './qqc-navigation-handler.service';
import { IDLE_VERDICT_STATE } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';

/**
 * REGRESSION (Dependency Injection quiz: Q1, Q2 answered correctly, then Q1, Q2, Q3, Q2, tab hidden ~30 s, tab shown).
 *
 * On tab return the fast path adds the hidden time to the question's elapsed time and, once that reaches the question's duration, expires the question: it
 * marks it timed out and sends an EMPTY selection to /check. The timer of an answered question is stopped, so its stored elapsed time is meaningless, and
 * the question is already settled. The needless request carried the whole risk: when it failed, "We couldn't verify your answer" replaced a correct,
 * verified answer. The expiry must only ever apply to a question that is still open.
 */
describe('tab-return fast-path expiry', () => {
  const QUIZ = 'dependency-injection';
  const Q2 = 'In a modern Angular app, when is the inject() function especially useful?';

  function handler(verdict: Partial<QuestionVerdictState>, opts: { elapsedAtHide?: number; hiddenMs?: number } = {}) {
    const h: any = Object.create(QqcNavigationHandlerService.prototype);
    h.timerService = { timePerQuestion: 30, elapsedTime$: of(opts.elapsedAtHide ?? 4) };
    h.explanationTextService = { shouldDisplayExplanation$: of(false) };
    h.quizService = {
      quizId: QUIZ,
      questions: [{ questionText: 'Q1?' }, { questionText: Q2 }, { questionText: 'Q3?' }],
      getQuestionsInDisplayOrder: () => [{ questionText: 'Q1?' }, { questionText: Q2 }, { questionText: 'Q3?' }]
    };
    h.verdicts = { verdictFor: () => ({ ...IDLE_VERDICT_STATE, ...verdict }) };
    h._elapsedAtHide = opts.elapsedAtHide ?? 4;
    h._hiddenAt = performance.now() - (opts.hiddenMs ?? 30000);
    h._wasHidden = true;
    return h as QqcNavigationHandlerService;
  }
  const params = { currentQuestionIndex: 1, displayExplanation: false, normalizeIndex: (i: number) => i };

  it('does NOT expire a question that was answered correctly (resolved verdict), however long the tab was hidden', async () => {
    const h = handler({ phase: 'resolved', isResolvedCorrect: true, selectedOptionTexts: ['when you need a dependency outside a constructor'] });
    await expect(h.checkFastPathExpiry(params)).resolves.toEqual({ shouldExpire: false, expiredIndex: -1 });
  });

  it('does NOT expire a question that was answered wrong either: it is settled', async () => {
    const h = handler({ phase: 'resolved', isResolvedCorrect: false, selectedOptionTexts: ['only inside html templates.'] });
    await expect(h.checkFastPathExpiry(params)).resolves.toEqual({ shouldExpire: false, expiredIndex: -1 });
  });

  it('still expires an OPEN question whose time ran out while the tab was hidden', async () => {
    const h = handler({}, { elapsedAtHide: 4, hiddenMs: 30000 });
    await expect(h.checkFastPathExpiry(params)).resolves.toEqual({ shouldExpire: true, expiredIndex: 1 });
  });

  it('does not expire an open question that still has time left', async () => {
    const h = handler({}, { elapsedAtHide: 4, hiddenMs: 5000 });
    await expect(h.checkFastPathExpiry(params)).resolves.toEqual({ shouldExpire: false, expiredIndex: -1 });
  });
});
