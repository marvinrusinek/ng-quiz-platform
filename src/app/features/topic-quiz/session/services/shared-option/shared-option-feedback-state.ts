import type { FeedbackContext } from './shared-option-feedback.service';
import type { SharedOptionHost } from './shared-option-host.types';

/**
 * The feedback and selection state of a shared-option row group: rebuilding the show-feedback map, regenerating the feedback configs, applying a single-select click and
 * snapshotting the feedback context. Pure functions over the component members they read and write, moved out of SharedOptionOrchestratorService unchanged. They inject no
 * service, so the binding and init services can call them without a cycle through the orchestrator.
 */
type FeedbackMapHost = Pick<SharedOptionHost, 'feedbackManager' | 'optionBindings' | 'lastFeedbackOptionId' | 'selectedOptionHistory' | 'showFeedback' | 'showFeedbackForOption' | 'cdRef'>;

export function rebuildShowFeedbackMapFromBindings(host: FeedbackMapHost): void {
  const result = host.feedbackManager.rebuildShowFeedbackMapFromBindings(host.optionBindings(), host.lastFeedbackOptionId, host.selectedOptionHistory);
  host.showFeedback.set(result.showFeedback);
  host.showFeedbackForOption = result.showFeedbackForOption;
  for (const b of host.optionBindings() ?? []) {
    b.showFeedbackForOption = host.showFeedbackForOption;
    if (host.showFeedback()) b.showFeedback = true;
  }
  host.cdRef.markForCheck();
}

export function regenerateFeedback(host: Pick<SharedOptionHost, 'feedbackManager' | 'optionsToDisplay' | 'optionBindings' | 'feedbackConfigs' | 'cdRef'>, idx: number): void {
  const result = host.feedbackManager.regenerateFeedback(idx, host.optionsToDisplay, host.optionBindings());
  if (result) {
    host.feedbackConfigs = result.feedbackConfigs;
    host.cdRef.markForCheck();
  }
}

export function updateSelections(
  host: Pick<SharedOptionHost, 'optionSelectionUiService' | 'optionBindings' | 'selectedOptionHistory' | 'showFeedback' | 'rebuildShowFeedbackMapFromBindings' | 'cdRef'>,
  rawSelectedId: number | string
): void {
  host.optionSelectionUiService.applySingleSelectClick(host.optionBindings(), rawSelectedId, host.selectedOptionHistory);
  if (host.showFeedback()) {
    host.rebuildShowFeedbackMapFromBindings();
  }
  host.cdRef.markForCheck();
}

export function buildFeedbackContext(
  host: Pick<
    SharedOptionHost,
    | 'optionsToDisplay' | 'currentQuestion' | 'type' | 'selectedOptions' | 'optionBindings' | 'timerExpiredForQuestion' | 'getActiveQuestionIndex' | 'showFeedbackForOption'
    | 'feedbackConfigs' | 'lastFeedbackOptionId' | 'lastFeedbackQuestionIndex' | 'selectedOptionId' | 'isMultiMode' | '_feedbackDisplay' | '_multiSelectByQuestion' | '_correctIndicesByQuestion'
  >
): FeedbackContext {
  return {
    optionsToDisplay: host.optionsToDisplay,
    currentQuestion: host.currentQuestion(),
    type: host.type as 'single' | 'multiple',
    selectedOptions: host.selectedOptions,
    optionBindings: host.optionBindings(),
    timerExpiredForQuestion: host.timerExpiredForQuestion(),
    activeQuestionIndex: host.getActiveQuestionIndex(),
    showFeedbackForOption: host.showFeedbackForOption,
    feedbackConfigs: host.feedbackConfigs,
    lastFeedbackOptionId: host.lastFeedbackOptionId as number,
    lastFeedbackQuestionIndex: host.lastFeedbackQuestionIndex,
    selectedOptionId: host.selectedOptionId(),
    isMultiMode: host.isMultiMode,
    _feedbackDisplay: host._feedbackDisplay,
    _multiSelectByQuestion: host._multiSelectByQuestion,
    _correctIndicesByQuestion: host._correctIndicesByQuestion
  };
}
