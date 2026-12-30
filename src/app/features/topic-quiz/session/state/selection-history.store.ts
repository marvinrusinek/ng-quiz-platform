import { Service } from '@angular/core';

import { SelectedOption } from '@shared/models';
import { norm } from '@shared/utils/text-norm';

/**
 * What the player picked and saw on a question, remembered for revisits: the selection HISTORY (every pick, by question) and the REVISIT display (the first-visit
 * selected texts, normalized). Extracted from SelectedOptionService, unchanged; nothing in here depends on any other service.
 *
 * SelectedOptionService exposes `history` as `_selectionHistory` because SelectionCrudService and SelectionPersistenceService read and write that map directly.
 */
@Service()
export class SelectionHistoryStore {
  /** Every pick per question (deduplicated by option id + display index). The map instance is shared with the collaborators that persist and update it. */
  readonly history = new Map<number, SelectedOption[]>();

  /** The first-visit selected texts per question, normalized (what a revisit shows as the earlier answer). Captured when the player leaves a question. */
  private readonly revisit = new Map<number, Set<string>>();

  /** Forgets every first-visit snapshot (a full reset); the history map is cleared through `history`. */
  clearRevisitDisplays(): void {
    this.revisit.clear();
  }

  /** Add entries to selection history without replacing existing ones.
   *  Used by the correct-click handler to persist previously-clicked wrong
   *  options so that subsequent saveState() calls don't lose them. */
  addToSelectionHistory(
    questionIndex: number,
    entries: SelectedOption[]
  ): void {
    const history = this.history.get(questionIndex) ?? [];
    for (const entry of entries) {
      const already = history.some(
        (historyEntry) =>
          historyEntry.optionId === entry.optionId &&
          historyEntry.displayIndex === entry.displayIndex
      );
      if (!already) history.push(entry);
    }
    this.history.set(questionIndex, history);
  }

  /** Snapshot the selected option texts for a question, for revisit repaint. */
  captureRevisitDisplay(questionIndex: number, selectedTexts: string[]): void {
    const set = new Set<string>();
    for (const text of selectedTexts) {
      const normalized = norm(text);
      if (normalized) set.add(normalized);
    }
    if (set.size > 0) this.revisit.set(questionIndex, set);
    // Empty read: leave any existing snapshot intact rather than wiping it. The
    // capture sources (uiSelectedTexts signal) can momentarily read empty due
    // to change-detection timing, and deleting a good snapshot there is exactly
    // what broke "complete a partial multi-answer on revisit".
  }

  /**
   * Texts of the options recorded in _selectionHistory for a question. Unlike
   * the uiSelectedTexts signal, _selectionHistory is written synchronously on
   * every click (SelectionCrudService.setSelectedOptionsForQuestion) and is
   * intact at nav-capture time, so this is a DETERMINISTIC source for the
   * revisit snapshot.
   */
  getSelectionHistoryTextsForQuestion(questionIndex: number): string[] {
    const history = this.history.get(questionIndex) ?? [];
    return history
      .filter(
        (entry: any) =>
          entry && (entry.selected || entry.highlight || entry.showIcon)
      )
      .map((entry: any) => entry?.text)
      .filter(
        (text: any): text is string =>
          typeof text === 'string' && text.length > 0
      );
  }

  /** True if this question has a revisit-display snapshot (was engaged). */
  hasRevisitDisplay(questionIndex: number): boolean {
    return (this.revisit.get(questionIndex)?.size ?? 0) > 0;
  }

  /**
   * Was this option (by text) selected when the user last left the question?
   */
  wasTextSelectedOnLastVisit(
    questionIndex: number,
    optionText: string
  ): boolean {
    const set = this.revisit.get(questionIndex);
    return !!set && set.has(norm(optionText));
  }

  /**
   * The first-visit selected-text snapshot for a question (normalized), or
   * undefined.
   */
  getRevisitDisplayTexts(
    questionIndex: number
  ): ReadonlySet<string> | undefined {
    return this.revisit.get(questionIndex);
  }

  wasOptionSelectedForQuestion(
    questionIndex: number,
    optionText: string
  ): boolean {
    const normalizedText = norm(optionText);

    return (this.history.get(questionIndex) ?? []).some(
      (selected: SelectedOption) => norm(selected?.text) === normalizedText
    );
  }
}
