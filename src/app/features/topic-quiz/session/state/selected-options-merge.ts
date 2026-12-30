import { SelectedOption } from '@shared/models';

/**
 * The selections to show for ONE question, from every source we keep, in a fixed order of trust. Pure (the storage read happens in SelectionPersistenceService),
 * extracted from SelectedOptionService.getSelectedOptionsForQuestion, unchanged.
 *
 *  1. The durable per-question copy in sessionStorage FIRST: the cleanest source of truth. Entries are keyed by option id + display index. The selection
 *     HISTORY is unioned in so previously clicked entries that were lost from it (an intermediate save wrote only the current selection) still surface: only
 *     entries that were highlighted AND showed their icon, added as selected:false, and never duplicating a stored key. The history is NOT used when nothing is stored.
 *  2. Only if that gave nothing (during live interaction the durable copy may not be written yet): the refresh backup, then the live map, which OVERRIDES an
 *     entry with the same key.
 */
export interface SelectedOptionSources {
  /** The parsed durable copy, or null when absent / unparsable / not an array. */
  stored: unknown[] | null;
  history: SelectedOption[];
  backup: SelectedOption[];
  live: SelectedOption[];
}

export function mergeSelectedOptions(sources: SelectedOptionSources): SelectedOption[] {
  const merged = new Map<string, SelectedOption>();
  const keyOf = (option: any) => `${option?.optionId ?? '?'}|${option?.displayIndex ?? option?.index ?? -1}`;

  if (sources.stored) {
    for (const option of sources.stored) {
      if (option) merged.set(keyOf(option), option as SelectedOption);
    }
    for (const historyEntry of sources.history) {
      if (!historyEntry || historyEntry.optionId == null) continue;
      if (historyEntry.highlight !== true || historyEntry.showIcon !== true) continue;
      const key = keyOf(historyEntry);
      if (!merged.has(key)) merged.set(key, { ...historyEntry, selected: false } as any);
    }
  }

  if (merged.size === 0) {
    for (const option of sources.backup) if (option) merged.set(keyOf(option), option);
    for (const option of sources.live) if (option) merged.set(keyOf(option), option);
  }

  return Array.from(merged.values());
}
