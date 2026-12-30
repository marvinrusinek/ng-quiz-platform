import type { QuizQuestion } from '@shared/models';
import { declaredIsMultiAnswer } from '@shared/utils/question-type-authority';

import type { OptionClickHandlerService } from '@features/topic-quiz/session/options/engine/option-click-handler.service';

/**
 * Which question a shared-option row group is on, and whether it is a multi-answer question. Pure functions over the few component members they read, moved out of
 * SharedOptionOrchestratorService unchanged (same precedence, same flooring, same display-order lookup); the component's one-line forwarders call them, and no service
 * is injected here, so nothing can form a cycle through the component.
 */

/** The component members the indexing reads. */
export interface QuestionIndexHost {
  questionIndex(): number | null | undefined;
  currentQuestionIndex?: number;
  resolvedQuestionIndex: number | null;
  quizService: any;
  getActiveQuestionIndex(): number;
}

/** The component members the multi-mode decision reads and writes. */
export interface MultiModeHost {
  getActiveQuestionIndex(): number;
  getQuestionAtDisplayIndex(displayIndex: number): QuizQuestion | null;
  currentQuestion(): QuizQuestion | null;
  clickHandler: Pick<OptionClickHandlerService, 'detectMultiMode'>;
  type: any;
  config(): { type?: unknown } | null | undefined;
  _isMultiModeCache: boolean | null;
}

export function resolveCurrentQuestionIndex(host: Pick<QuestionIndexHost, 'getActiveQuestionIndex'>): number {
  const active = host.getActiveQuestionIndex();
  return Number.isFinite(active) ? Math.max(0, Math.floor(active)) : 0;
}

/** Precedence: the questionIndex input, the currentQuestionIndex field, the resolved index, the quiz service, then 0 (non-finite values are skipped at every step). */
export function getActiveQuestionIndex(host: QuestionIndexHost): number {
  const qi = host.questionIndex();
  if (typeof qi === 'number' && Number.isFinite(qi)) return qi;

  if (typeof host.currentQuestionIndex === 'number' && Number.isFinite(host.currentQuestionIndex)) {
    return host.currentQuestionIndex;
  }
  if (Number.isFinite(host.resolvedQuestionIndex)) {
    return host.resolvedQuestionIndex!;
  }
  const svcIndex = host.quizService?.getCurrentQuestionIndex?.() ?? host.quizService?.currentQuestionIndex;
  if (typeof svcIndex === 'number' && Number.isFinite(svcIndex)) return svcIndex;

  return 0;
}

export function normalizeQuestionIndex(candidate: unknown): number | null {
  if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
    return null;
  }
  if (candidate < 0) return 0;
  return Math.floor(candidate);
}

export function updateResolvedQuestionIndex(
  host: { resolvedQuestionIndex: number | null; normalizeQuestionIndex(candidate: unknown): number | null },
  candidate: unknown
): void {
  if (typeof candidate !== 'number' && candidate !== null) return;

  const normalized = host.normalizeQuestionIndex(candidate);
  if (normalized !== null) host.resolvedQuestionIndex = normalized;
}

/** The question at a DISPLAY position: the shuffled order when shuffle is on and populated, else the canonical order. */
export function getQuestionAtDisplayIndex(host: { quizService: any }, displayIndex: number): QuizQuestion | null {
  const isShuffled = host.quizService?.isShuffleEnabled?.() && host.quizService?.shuffledQuestions?.length > 0;
  const questionSource = isShuffled ? host.quizService.shuffledQuestions : host.quizService?.questions;
  return questionSource?.[displayIndex] ?? null;
}

/**
 * S5b: question TYPE comes from the API-declared `question.type` (`declaredIsMultiAnswer`) first. `detectMultiMode` stays as the direct fallback: it reads only the
 * CURRENT question's own data (no global bank). The result is also written to the component's `_isMultiModeCache` for the code that reads it.
 */
export function isMultiMode(host: MultiModeHost): boolean {
  const idx = host.getActiveQuestionIndex();

  // Always resolve the display-order question for this index
  const currentQ = host.getQuestionAtDisplayIndex(idx) ?? host.currentQuestion();

  const declaredMulti = declaredIsMultiAnswer(currentQ);
  const result = declaredMulti !== null ? declaredMulti : host.clickHandler.detectMultiMode(currentQ, host.type, host.config()?.type as any);

  // Update cache for other code that reads it
  host._isMultiModeCache = result;
  return result;
}
