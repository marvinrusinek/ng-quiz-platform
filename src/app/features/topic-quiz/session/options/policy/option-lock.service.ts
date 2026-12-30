import { Service, inject } from '@angular/core';

import { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';

import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import { OptionLockStateService } from '@features/topic-quiz/session/state/option-lock-state.service';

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
}
