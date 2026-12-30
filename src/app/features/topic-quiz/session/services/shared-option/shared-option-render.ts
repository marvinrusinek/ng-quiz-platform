import type { SharedOptionHost } from './shared-option-host.types';

/**
 * Render-state helpers of a shared-option row group: the render-ready flag, the single pending highlight frame, and the question type once the options are populated.
 * Pure functions over the component members they read and write, moved out of SharedOptionOrchestratorService unchanged; they inject no service.
 */
export function markRenderReady(host: Pick<SharedOptionHost, 'optionBindings' | 'optionsToDisplay' | 'renderReady' | 'renderReadyChange'>, _reason: string): void {
  const bindingsReady = Array.isArray(host.optionBindings()) && host.optionBindings().length > 0;
  const optionsReady = Array.isArray(host.optionsToDisplay) && host.optionsToDisplay.length > 0;

  if (bindingsReady && optionsReady) {
    host.renderReady.set(true);
    host.renderReadyChange.emit(true);
  }
}

/** At most one animation frame is pending: a new request cancels the previous one. */
export function deferHighlightUpdate(host: Pick<SharedOptionHost, '_pendingHighlightRAF'>, callback: () => void): void {
  if (host._pendingHighlightRAF !== null) {
    cancelAnimationFrame(host._pendingHighlightRAF);
  }
  host._pendingHighlightRAF = requestAnimationFrame(() => {
    host._pendingHighlightRAF = null;
    callback();
  });
}

export function finalizeOptionPopulation(
  host: Pick<SharedOptionHost, 'optionsToDisplay' | 'type' | 'quizService' | 'getActiveQuestionIndex' | 'currentQuestion' | 'determineQuestionType'>
): void {
  if (!host.optionsToDisplay?.length) return;

  if (host.type !== 'multiple') {
    // In shuffled mode, use display-order question (currentQuestion may be wrong)
    const qs: any = host.quizService;
    const isShuf = qs?.isShuffleEnabled?.() && Array.isArray(qs?.shuffledQuestions) && qs.shuffledQuestions.length > 0;
    const displayIdx = host.getActiveQuestionIndex();
    const cq = host.currentQuestion();
    const questionForType = isShuf ? (qs?.getQuestionsInDisplayOrder?.()?.[displayIdx] ?? qs?.shuffledQuestions?.[displayIdx] ?? cq) : cq;
    host.type = questionForType ? host.determineQuestionType(questionForType) : 'single';
  }
}
