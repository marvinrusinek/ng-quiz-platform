import { TestBed } from '@angular/core/testing';

import { SelectedOption } from '@shared/models';
import { SK_DOT_CONFIRMED, SK_SEL_Q, SK_SELECTED_OPTIONS_MAP } from '@shared/constants/session-keys';

import { SelectionPersistenceService, SelectionStateContext } from './selection-persistence.service';

/**
 * CHARACTERIZATION of SelectionPersistenceService (the file had no spec). Phase 4 of the SelectedOptionService refactor moves more storage logic into it, and
 * replaces the untyped `this as any` host, so what it does TODAY is pinned here with a plain context object (no SelectedOptionService involved).
 */
const O = (id: number, text: string, extra: Partial<SelectedOption> = {}): SelectedOption =>
  ({ optionId: id, text, displayIndex: id, questionIndex: 0, selected: true, highlight: true, showIcon: true, ...extra }) as SelectedOption;

function ctx(): SelectionStateContext & { sigValue: Map<number, SelectedOption[]> | null } {
  const c: any = {
    rawSelectionsMap: new Map(),
    selectedOptionsMap: new Map(),
    clickConfirmedDotStatus: new Map(),
    _selectionHistory: new Map(),
    _refreshBackup: new Map(),
    sigValue: null
  };
  c.selectedOptionsMapSig = { set: (v: Map<number, SelectedOption[]>) => (c.sigValue = v) };
  return c;
}

describe('SelectionPersistenceService characterization', () => {
  let service: SelectionPersistenceService;
  const realEntries = (performance as any).getEntriesByType;
  /** jsdom has no navigation timing: loadState reads it, so each test says what the browser would report ('reload', 'navigate' or no entry at all). */
  const navigation = (type: string | null): void => {
    (performance as any).getEntriesByType = jest.fn(() => (type === null ? [] : [{ type }]));
  };
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    navigation('navigate');
    TestBed.resetTestingModule();
    service = TestBed.inject(SelectionPersistenceService);
  });
  afterEach(() => {
    (performance as any).getEntriesByType = realEntries;
  });

  it('WITHOUT navigation timing (a jsdom-like environment) loadState throws inside its own try/catch after the raw selections, history and backup: the dot status and per-question restore are skipped and nothing escapes', () => {
    (performance as any).getEntriesByType = undefined;
    sessionStorage.setItem(SK_DOT_CONFIRMED + 0, 'correct');
    sessionStorage.setItem('rawSelectionsMap', JSON.stringify({ 0: [{ optionId: 1, text: 'A' }] }));
    const c = ctx();
    expect(() => service.loadState(c, true)).not.toThrow();
    expect(c.rawSelectionsMap.get(0)).toEqual([{ optionId: 1, text: 'A' }]);
    expect(c.clickConfirmedDotStatus.size).toBe(0);
  });

  it('a refresh / existing attempt restores: the dot status, the user clicks (highlight AND icon), the history, and sets the refresh backup and the signal', () => {
    sessionStorage.setItem(SK_SELECTED_OPTIONS_MAP, JSON.stringify({ 0: [O(1, 'A'), O(2, 'auto', { highlight: true, showIcon: false })] }));
    sessionStorage.setItem(SK_SEL_Q + 0, JSON.stringify([O(1, 'A'), O(3, 'auto-revealed', { _autoRevealedCorrect: true, selected: false } as any)]));
    sessionStorage.setItem(SK_DOT_CONFIRMED + 0, 'correct');
    sessionStorage.setItem(SK_DOT_CONFIRMED + 1, 'maybe'); // not a valid value
    sessionStorage.setItem('selectionHistory', JSON.stringify({ 0: [O(1, 'A')] }));
    sessionStorage.setItem('rawSelectionsMap', JSON.stringify({ 0: [{ optionId: 1, text: 'A' }] }));
    const c = ctx();

    service.loadState(c, true); // an existing attempt restores like a refresh whatever the navigation type

    expect(c.clickConfirmedDotStatus.get(0)).toBe('correct');
    expect(c.clickConfirmedDotStatus.has(1)).toBe(false);
    expect([...c.selectedOptionsMap.keys()]).toEqual([0]);
    expect(c.selectedOptionsMap.get(0)!.map((o) => o.text)).toEqual(['A']); // the auto-revealed entry is not a user click
    expect(c._selectionHistory.get(0)!.map((o) => o.text)).toEqual(['A']);
    expect(c.rawSelectionsMap.get(0)).toEqual([{ optionId: 1, text: 'A' }]);
    expect([...c._refreshBackup.keys()]).toEqual([0]);
    expect([...(c.sigValue ?? new Map()).keys()]).toEqual([0]);
  });

  it('a plain navigation (not a reload) with nothing per-question stored is a fresh start: stale keys are removed and the maps cleared', () => {
    sessionStorage.setItem(SK_DOT_CONFIRMED + 0, 'correct');
    sessionStorage.setItem('rawSelectionsMap', '{}');
    sessionStorage.setItem(SK_SELECTED_OPTIONS_MAP, '{}');
    const c = ctx();
    c.selectedOptionsMap.set(5, [O(1, 'A')]);
    navigation('navigate');

    service.loadState(c, false);

    expect(sessionStorage.getItem(SK_DOT_CONFIRMED + 0)).toBeNull();
    expect(sessionStorage.getItem('rawSelectionsMap')).toBeNull();
    expect(sessionStorage.getItem(SK_SELECTED_OPTIONS_MAP)).toBeNull();
    expect(c.selectedOptionsMap.size).toBe(0);
    expect(c.clickConfirmedDotStatus.size).toBe(0);
  });

  it('a reload restores like an existing attempt', () => {
    navigation('reload');
    sessionStorage.setItem(SK_SEL_Q + 2, JSON.stringify([O(7, 'G')]));
    sessionStorage.setItem(SK_DOT_CONFIRMED + 2, 'wrong');
    const c = ctx();
    service.loadState(c, false);
    expect(c.clickConfirmedDotStatus.get(2)).toBe('wrong');
    expect(c.selectedOptionsMap.get(2)!.map((o) => o.text)).toEqual(['G']);
  });

  it('with NO navigation entry at all, a stored per-question selection counts as a refresh', () => {
    navigation(null);
    sessionStorage.setItem(SK_SEL_Q + 2, JSON.stringify([O(7, 'G')]));
    const c = ctx();
    service.loadState(c, false);
    expect(c.selectedOptionsMap.get(2)!.map((o) => o.text)).toEqual(['G']);
  });

  it('saveState writes the raw selections, the selected map and the history', () => {
    const c = ctx();
    c.rawSelectionsMap.set(0, [{ optionId: 1, text: 'A' }]);
    c.selectedOptionsMap.set(0, [O(1, 'A')]);
    c._selectionHistory.set(0, [O(1, 'A')]);
    service.saveState(c);
    expect(JSON.parse(sessionStorage.getItem('rawSelectionsMap')!)).toEqual({ 0: [{ optionId: 1, text: 'A' }] });
    expect(Object.keys(JSON.parse(sessionStorage.getItem(SK_SELECTED_OPTIONS_MAP)!))).toEqual(['0']);
    expect(Object.keys(JSON.parse(sessionStorage.getItem('selectionHistory')!))).toEqual(['0']);
    expect(sessionStorage.getItem(SK_SEL_Q + 0)).not.toBeNull(); // the durable per-question copy
    c._selectionHistory.clear();
    service.saveState(c);
    expect(sessionStorage.getItem('selectionHistory')).toBeNull();
  });

  it('clearSessionKeys and clearPerQuestionSessionKey only remove their own keys', () => {
    sessionStorage.setItem(SK_SEL_Q + 0, '[]');
    sessionStorage.setItem(SK_SEL_Q + 1, '[]');
    sessionStorage.setItem('keepMe', '1');
    service.clearPerQuestionSessionKey(0);
    expect(sessionStorage.getItem(SK_SEL_Q + 0)).toBeNull();
    expect(sessionStorage.getItem(SK_SEL_Q + 1)).not.toBeNull();
    expect(sessionStorage.getItem('keepMe')).toBe('1');
  });
});

describe('SelectionPersistenceService reads and clears used by SelectedOptionService', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });
  const service = () => new SelectionPersistenceService();

  it('readStoredSelections: the parsed array, or null when absent, unparsable or not an array', () => {
    sessionStorage.setItem(SK_SEL_Q + 0, JSON.stringify([O(1, 'A')]));
    sessionStorage.setItem(SK_SEL_Q + 1, '{not json');
    sessionStorage.setItem(SK_SEL_Q + 2, '{"a":1}');
    expect((service().readStoredSelections(0) as SelectedOption[]).map((o) => o.text)).toEqual(['A']);
    expect(service().readStoredSelections(1)).toBeNull();
    expect(service().readStoredSelections(2)).toBeNull();
    expect(service().readStoredSelections(3)).toBeNull();
  });

  it('clearQuestionSessionKeys removes every per-question selection and display-mode key and nothing else', () => {
    sessionStorage.setItem(SK_SEL_Q + 0, '[]');
    sessionStorage.setItem(SK_SEL_Q + 7, '[]');
    sessionStorage.setItem('displayMode_0', 'x');
    sessionStorage.setItem('keepMe', '1');
    service().clearQuestionSessionKeys();
    expect(Object.keys(sessionStorage)).toEqual(['keepMe']);
  });

  it('clearQuizLocalStorage removes the durable keys of that quiz only', () => {
    for (const k of ['selectedOptionsMap', 'userAnswers', 'savedQuestionIndex', 'currentQuestionIndex', 'quizState_q1', 'selectedOptions_q1', 'quizState_q2', 'other']) localStorage.setItem(k, '1');
    service().clearQuizLocalStorage('q1');
    expect(Object.keys(localStorage).sort()).toEqual(['other', 'quizState_q2']);
  });
});
