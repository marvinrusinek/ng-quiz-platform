
import {
  FeedbackProps
} from '@shared/models';
import { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';




import { feedbackAnchorMatches } from '@shared/utils/feedback-anchor';
import { resolveIsMultiAnswer } from '@shared/utils/question-type-authority';
import type { BindingServices } from './binding-services';
import type { FeedbackConfigHost } from './binding-host';

export type InlineFeedbackServices = Pick<BindingServices, 'clickHandler' | 'feedbackService'>;

/**
 * Inline feedback: building the feedback display for a restored answer, and finding the feedback config to show for one option. Moved out of SharedOptionBindingService unchanged; the services they use are passed in.
 */
/**
 * Set the feedback anchor for the restored selection (the LAST clicked option)
 * and build the feedback-display config when absent. Extracted verbatim.
 */
export function applyFeedbackDisplay(svc: InlineFeedbackServices, 
  comp: FeedbackConfigHost,
  saved: any[],
  savedByIndex: Map<number, any>,
  qIndex: number
): void {
  if (saved.length === 0) return;
  // reverse() finds the LAST selected option - where feedback should appear
  // (find() would return the lowest-index match, not the last clicked).
  const activeSelection =
    [...saved].reverse().find((s: any) => s?.selected === true) ??
    [...saved].reverse().find((s: any) => s?.showIcon === true) ??
    saved[saved.length - 1];

  const activeIdxRaw =
    (activeSelection as any).displayIndex ??
    (activeSelection as any).index ??
    (activeSelection as any).idx;
  const activeIdx =
    activeIdxRaw != null && Number.isFinite(Number(activeIdxRaw))
      ? Number(activeIdxRaw)
      : -1;

  if (activeIdx >= 0) {
    comp.lastFeedbackOptionId = activeIdx;
    comp.showFeedback.set(true);
  }

  if (
    !comp._feedbackDisplay ||
    (activeSelection as any)?._restorePartial === true
  ) {
    buildFeedbackDisplay(svc, 
      comp,
      activeSelection,
      activeIdx,
      savedByIndex,
      qIndex
    );
  }
}

/**
 * Build comp._feedbackDisplay for the restored selection: resolve the target
 * binding, compute the feedback + correct messages, and assemble the config.
 * Extracted verbatim.
 */
export function buildFeedbackDisplay(svc: InlineFeedbackServices, 
  comp: FeedbackConfigHost,
  activeSelection: any,
  activeIdx: number,
  savedByIndex: Map<number, any>,
  qIndex: number
): void {
  let targetIdx = activeIdx;
  if (targetIdx < 0) {
    for (const k of savedByIndex.keys()) {
      if (k > targetIdx) targetIdx = k;
    }
  }
  const targetBinding =
    targetIdx >= 0 ? comp.optionBindings()?.[targetIdx] : null;
  const cqForTarget = comp.currentQuestion();
  if (targetBinding && cqForTarget) {
    try {
      const lastSelectionOnly = [activeSelection] as any[];
      const feedbackText =
        svc.feedbackService.buildFeedbackMessage(
          cqForTarget,
          lastSelectionOnly,
          false,
          false,
          qIndex,
          comp.optionsToDisplay,
          // A partial question restored from its verdict: the LAST pick decides "Not this one" / "That's correct", exactly as on the click.
          activeSelection?._restorePartial === true ||
            activeSelection?._restoreSingleWrong === true
            ? targetBinding.option
            : undefined
        ) || '';
      let correctMessage = '';
      try {
        correctMessage = svc.feedbackService.setCorrectMessage(
          (comp.optionsToDisplay ?? []).filter(
            (o: any) => o && typeof o === 'object'
          ),
          cqForTarget
        );
      } catch (err: unknown) {
        console.error(
          'SharedOptionBindingService.rehydrateUiFromState correctMessage resolution failed:',
          err
        );
      }
      comp._feedbackDisplay = {
        idx: targetIdx,
        optionId: targetBinding.option?.optionId,
        config: {
          feedback: feedbackText,
          showFeedback: true,
          correctMessage,
          selectedOption: targetBinding.option,
          options: comp.optionsToDisplay ?? [],
          question: cqForTarget,
          idx: targetIdx
        } as FeedbackProps
      };
    } catch (err: unknown) {
      console.error('rehydrateUiFromState feedback-display failed:', err);
    }
  }
}

export function getInlineFeedbackConfig(svc: InlineFeedbackServices, 
  comp: FeedbackConfigHost,
  b: OptionBindings,
  i: number
): FeedbackProps | null {
  let config: FeedbackProps | null = null;

  if (
    feedbackAnchorMatches(comp._feedbackDisplay, b.option?.optionId, i) &&
    comp._feedbackDisplay!.config?.showFeedback
  ) {
    config = comp._feedbackDisplay!.config;
  } else if (comp.timerExpiredForQuestion()) {
    const cfg =
      comp.feedbackConfigs?.[b.option?.optionId ?? -1] ??
      comp.feedbackConfigs?.[comp.keyOf(b.option, i)];
    if (cfg?.showFeedback) config = cfg;
  }

  if (!config) return null;

  const qIdx = comp.getActiveQuestionIndex();

  const feedbackQ =
    comp.currentQuestion() ?? comp.getQuestionAtDisplayIndex(qIdx);

  let correctIndicesArr: number[] =
    comp._correctIndicesByQuestion?.get(qIdx) ?? [];
  if (correctIndicesArr.length === 0) {
    const result = svc.clickHandler.resolveCorrectIndices(
      feedbackQ,
      qIdx,
      comp.isMultiMode,
      comp.type
    );
    correctIndicesArr = result.correctIndices;
  }

  // Type from the declared type; correctIndicesArr stays as correctness.
  // REMOVE THE COUNT IN /questions CONTENT CUTOVER.
  const effectiveMultiMode = resolveIsMultiAnswer(
    feedbackQ,
    comp.isMultiMode ||
      comp.type === 'multiple' ||
      correctIndicesArr.length > 1
  );
  const durableSelected = comp._multiSelectByQuestion?.get(qIdx);

  if (
    effectiveMultiMode &&
    durableSelected &&
    durableSelected.size > 0 &&
    correctIndicesArr.length > 0
  ) {
    const clickState = svc.clickHandler.computeMultiAnswerClickState(
      i,
      durableSelected,
      correctIndicesArr
    );
    const newFeedback =
      svc.clickHandler.generateMultiAnswerFeedbackText(clickState);

    if (newFeedback !== config.feedback) {
      config = { ...config, feedback: newFeedback };
    }
  }

  return config;
}
