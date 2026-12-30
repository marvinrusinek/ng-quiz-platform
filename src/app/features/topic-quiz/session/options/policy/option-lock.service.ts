import { Service, inject } from '@angular/core';

import type { Option } from '@shared/models';
import { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';
import type { OptionClickHandlerService } from '@features/topic-quiz/session/options/engine/option-click-handler.service';
import type { OptionService } from '@features/topic-quiz/session/options/view/option.service';

import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import { OptionLockStateService } from '@features/topic-quiz/session/state/option-lock-state.service';

/** The component state the disabled-state decision reads. */
export interface DisabledStateHost {
  clickHandler: Pick<OptionClickHandlerService, 'computeDisabledState'>;
  currentQuestionIndex: number;
  readonly isMultiMode: boolean;
  forceDisableAll(): boolean;
  disabledOptionsPerQuestion: Map<number, Set<number>>;
  lockedIncorrectOptionIds: Set<number>;
  flashDisabledSet: Set<number>;
}

/** The component state the option-class decision reads. */
export interface OptionClassesHost {
  optionService: Pick<OptionService, 'getOptionClasses'>;
  highlightedOptionIds: Set<number | string>;
  flashDisabledSet: Set<number>;
  isLocked(binding: OptionBindings, displayIndex: number): boolean;
  timerExpiredForQuestion(): boolean;
}

@Service()
export class OptionLockService {
  // ── injects ─────────────────────────────────────────────────────
  private selectedOptionService = inject(SelectedOptionService);
  private readonly lockState = inject(OptionLockStateService);

  // ── public methods ──────────────────────────────────────────────
  isLocked(
    binding: OptionBindings,
    displayIndex: number,
    questionIndex: number
  ): boolean {
    try {
      // Prefer stable optionId; fallback to display index
      const id = binding.option.optionId ?? displayIndex;
      return this.lockState.isOptionLocked(questionIndex, id);
    } catch {
      return false;
    }
  }

  /** Whether an option is disabled right now: the click handler decides from the lock state the component holds. Moved out of SharedOptionOrchestratorService unchanged. */
  computeDisabledState(host: DisabledStateHost, option: Option, index: number): boolean {
    return host.clickHandler.computeDisabledState(option, index, {
      currentQuestionIndex: host.currentQuestionIndex,
      isMultiMode: host.isMultiMode,
      forceDisableAll: host.forceDisableAll(),
      disabledOptionsPerQuestion: host.disabledOptionsPerQuestion,
      lockedIncorrectOptionIds: host.lockedIncorrectOptionIds,
      flashDisabledSet: host.flashDisabledSet
    });
  }

  /** The CSS classes of one option row, from its binding, the highlight and flash sets, its lock verdict and the timer flag. Moved out of the orchestrator unchanged. */
  getOptionClasses(host: OptionClassesHost, binding: OptionBindings): { [key: string]: boolean } {
    return host.optionService.getOptionClasses(
      binding,
      binding.index,
      host.highlightedOptionIds,
      host.flashDisabledSet,
      host.isLocked(binding, binding.index),
      host.timerExpiredForQuestion()
    );
  }
}
