import { SelectedOption } from '@shared/models';

import { SelectionHistoryStore } from './selection-history.store';

const O = (id: number, text: string, extra: Partial<SelectedOption> = {}): SelectedOption =>
  ({ optionId: id, text, displayIndex: id, selected: true, ...extra }) as SelectedOption;

/** Direct tests of the store (the same behaviour is also characterized through SelectedOptionService's delegates). */
describe('SelectionHistoryStore', () => {
  let store: SelectionHistoryStore;
  beforeEach(() => (store = new SelectionHistoryStore()));

  it('history: adds without replacing, deduplicating by option id + display index, per question', () => {
    store.addToSelectionHistory(0, [O(1, 'A')]);
    store.addToSelectionHistory(0, [O(1, 'A'), O(2, 'B')]);
    store.addToSelectionHistory(0, [O(1, 'A again', { displayIndex: 5 })]); // same id, other display index: kept
    store.addToSelectionHistory(1, [O(1, 'A')]);
    expect(store.history.get(0)!.map((o) => o.text)).toEqual(['A', 'B', 'A again']);
    expect(store.history.get(1)!.length).toBe(1);
  });

  it('history texts only include selected / highlighted / icon-showing entries that have text', () => {
    store.addToSelectionHistory(0, [
      O(1, 'Picked'),
      O(2, 'Lit', { selected: false, highlight: true }),
      O(3, 'Icon', { selected: false, showIcon: true }),
      O(4, 'None', { selected: false }),
      O(5, '', { selected: true })
    ]);
    expect(store.getSelectionHistoryTextsForQuestion(0)).toEqual(['Picked', 'Lit', 'Icon']);
    expect(store.getSelectionHistoryTextsForQuestion(9)).toEqual([]);
  });

  it('wasOptionSelectedForQuestion matches ANY history entry by normalized text', () => {
    store.addToSelectionHistory(0, [O(4, 'Never', { selected: false })]);
    expect(store.wasOptionSelectedForQuestion(0, '  NEVER ')).toBe(true);
    expect(store.wasOptionSelectedForQuestion(0, 'other')).toBe(false);
  });

  it('revisit display: normalized, empties dropped, an all-empty capture records nothing, a later capture replaces', () => {
    store.captureRevisitDisplay(0, [' Alpha ', 'BETA', '', ' ']);
    expect([...(store.getRevisitDisplayTexts(0) ?? [])]).toEqual(['alpha', 'beta']);
    expect(store.hasRevisitDisplay(0)).toBe(true);
    expect(store.wasTextSelectedOnLastVisit(0, ' ALPHA')).toBe(true);
    store.captureRevisitDisplay(1, ['', ' ']);
    expect(store.hasRevisitDisplay(1)).toBe(false);
    store.captureRevisitDisplay(0, ['gamma']);
    expect([...(store.getRevisitDisplayTexts(0) ?? [])]).toEqual(['gamma']);
    store.captureRevisitDisplay(0, []);
    expect([...(store.getRevisitDisplayTexts(0) ?? [])]).toEqual(['gamma']);
  });

  it('clearRevisitDisplays forgets every snapshot but leaves the history map to its owner', () => {
    store.addToSelectionHistory(0, [O(1, 'A')]);
    store.captureRevisitDisplay(0, ['a']);
    store.clearRevisitDisplays();
    expect(store.hasRevisitDisplay(0)).toBe(false);
    expect(store.history.size).toBe(1);
  });
});
