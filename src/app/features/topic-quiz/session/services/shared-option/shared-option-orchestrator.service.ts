import { Service, inject } from '@angular/core';

import { Option, SelectedOption } from '@shared/models';
import { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';

import { SharedOptionClickService } from '@features/topic-quiz/session/options/engine/shared-option-click.service';
import { SharedOptionInitService, type SharedOptionInitHost } from '@features/topic-quiz/session/options/engine/shared-option-init.service';
import type { SharedOptionHost } from './shared-option-host.types';

type Host = SharedOptionHost;

@Service()
export class SharedOptionOrchestratorService {
  private readonly init = inject(SharedOptionInitService);
  private readonly click = inject(SharedOptionClickService);

  // ===== Lifecycle =====
  runOnInit(host: Host & SharedOptionInitHost): void {
    this.runInitializeQuestionIndex(host);
    this.init.resetStateForNewQuestion(host);
    this.init.subscribeToTimerExpiration(host);
    this.init.setupFallbackRendering(host);
    this.init.initializeConfiguration(host);
    this.init.initializeOptionDisplayWithFeedback(host);
    this.init.setupSubscriptions(host);
    this.init.subscribeToSelectionChanges(host);
  }

  runAfterViewInit(host: Host & SharedOptionInitHost): void {
    host.viewReady.set(true);
    this.init.setupRehydrateTriggers(host);

    if (!host.optionBindings()?.length && host.optionsToDisplay?.length) {
      host.generateOptionBindings();
    }
  }

  runOnDestroy(_host: Host): void {
    // Subscriptions cleaned up via takeUntilDestroyed(destroyRef)
  }

  // ===== Index helpers =====
  runInitializeQuestionIndex(host: Host): void {
    const qIndex =
      host.questionIndex() ??
      host.currentQuestionIndex ??
      host.config()?.idx ??
      host.quizService?.currentQuestionIndex ??
      0;
    host.lastProcessedQuestionIndex = qIndex;
    host.updateResolvedQuestionIndex(qIndex);
  }

  runDisplayFeedbackForOption(
    host: Host,
    option: SelectedOption,
    index: number,
    optionId: number
  ): void {
    if (!option) return;
    const ctx = host.buildFeedbackContext();
    const result = host.feedbackManager.displayFeedbackForOption(
      option,
      index,
      optionId,
      ctx
    );
    if (!result) return;
    host.showFeedback.set(result.showFeedback);
    host.showFeedbackForOption = result.showFeedbackForOption;
    host.feedbackConfigs = result.feedbackConfigs;
    host.currentFeedbackConfig = result.currentFeedbackConfig;
    host.activeFeedbackConfig.set(result.activeFeedbackConfig);
    host.lastFeedbackOptionId = result.lastFeedbackOptionId;
    host.lastFeedbackQuestionIndex = result.lastFeedbackQuestionIndex;
    host.cdRef.markForCheck();
  }

  runOnVisibilityChange(host: Host): void {
    if (document.visibilityState !== 'visible') {
      return;
    }
    try {
      this.click.ensureOptionsToDisplay(host);
      this.click.preserveOptionHighlighting(host);
      host.cdRef.markForCheck();
    } catch (err: unknown) {
      console.error(
        'SharedOptionOrchestratorService.runOnVisibilityChange visibility handling failed:',
        err
      );
    }
  }

  runOnOptionInteraction(
    host: Host,
    binding: OptionBindings,
    index: number,
    event: MouseEvent
  ): void {
    if (host.isDisabled(binding, index)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const target = event.target as HTMLElement;
    if (target.tagName === 'INPUT') return;
    host.runOptionContentClick(binding, index, event);
  }

  runResetUIForNewQuestion(host: Host): void {
    host.hasUserClicked.set(false);
    host.optionBindingsInitialized.set(false);
    host.highlightedOptionIds.clear();
    host.selectedOptionMap.clear();
    host.showFeedbackForOption = {};
    host.lastFeedbackOptionId = -1;
    host.lastSelectedOptionId = -1;
    host.selectedOptionHistory = [];
    host.feedbackConfigs = {};
    host.lockedIncorrectOptionIds.clear();
    host.timerExpiredForQuestion.set(false);
    host._timerExpiryHandled = false;
    host.forceDisableAll.set(false);
    host.timeoutCorrectOptionKeys?.clear?.();
    host.flashDisabledSet?.clear?.();
  }

  runInitializeOptionBindings(host: Host): void {
    if (host.optionBindingsInitialized()) return;

    host.optionBindingsInitialized.set(true);
    if (!host.optionsToDisplay?.length) {
      host.optionBindingsInitialized.set(false);
      return;
    }
    host.generateOptionBindings();
  }

  runEnsureOptionIds(host: Host): void {
    for (const [index, option] of (host.optionsToDisplay ?? []).entries()) {
      const id = Number(option.optionId);
      if (option.optionId == null || isNaN(id) || id < 0) {
        option.optionId = index;
      }
    }
  }

  runFindBindingByOptionId(
    host: Host,
    optionId: number
  ): { b: OptionBindings; i: number } | null {
    const opts = host.optionBindings() ?? [];
    const i = opts.findIndex((x: OptionBindings, idx: number) => {
      const explicitId = x?.option?.optionId;
      const effectiveId =
        explicitId != null && Number(explicitId) > -1
          ? Number(explicitId)
          : idx;
      return effectiveId === Number(optionId);
    });
    if (i < 0) return null;
    return { b: opts[i], i };
  }

  runCanShowOptions(host: Host): boolean {
    const hasBindings = (host.optionBindings()?.length ?? 0) > 0;
    // Primary path: strict gating
    if (hasBindings && this.runCanDisplayOptions(host) && host.renderReady())
      return true;
    // Resilience fallback: form + every binding has an option resolved
    const bindings = host.optionBindings();
    const everyHasOption =
      Array.isArray(bindings) &&
      bindings.length > 0 &&
      bindings.every((b: OptionBindings) => !!b?.option);
    return !!host.form && everyHasOption;
  }

  runCanDisplayOptions(host: Host): boolean {
    return (
      !!host.form &&
      host.renderReady() &&
      host.showOptions() &&
      Array.isArray(host.optionBindings()) &&
      host.optionBindings().length > 0 &&
      host.optionBindings().every((b: OptionBindings) => !!b.option)
    );
  }

  runShouldShowIcon(host: Host, option: Option, i: number): boolean {
    const k = host.keyOf(option, i);
    const showFromCfg = !!host.feedbackConfigs[k]?.showFeedback;
    const showLegacy = !!(option as any).showIcon;
    return showFromCfg || showLegacy;
  }
}
