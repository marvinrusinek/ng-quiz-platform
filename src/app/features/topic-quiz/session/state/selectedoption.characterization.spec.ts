import { TestBed } from '@angular/core/testing';
import { Subject, of } from 'rxjs';

import { QuestionType, SelectedOption } from '@shared/models';
import { SK_DISPLAY_MODE, SK_DOT_CONFIRMED, SK_SEL_Q } from '@shared/constants/session-keys';

import { AnswerEvaluationService } from './answer-evaluation.service';
import { NextButtonStateService } from './next-button-state.service';
import { OptionFeedbackStateService } from './option-feedback-state.service';
import { OptionIdResolverService } from './option-id-resolver.service';
import { OptionLockStateService } from './option-lock-state.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { SelectedOptionService } from './selectedoption.service';
import { SelectionCrudService } from './selection-crud.service';
import { SelectionPersistenceService } from './selection-persistence.service';
import { SoundPlayerService } from '@features/topic-quiz/session/services/sound/sound-player.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import { QuestionResolutionStateService } from './question-resolution-state.service';

/**
 * CHARACTERIZATION of SelectedOptionService (Phase 0 of the SelectedOptionService refactor). These tests pin what the service does TODAY, so that each later phase
 * (dead-code removal, verdict coordinator, history store, persistence consolidation, wrapper removal) can be shown to change nothing observable. They document
 * behaviour; they are not a statement that every behaviour is desirable (for example `clearState` leaves the in-memory dot maps alone).
 */

const O = (id: number, text: string, extra: Partial<SelectedOption> = {}): SelectedOption =>
  ({ optionId: id, text, displayIndex: id, questionIndex: 0, selected: true, ...extra }) as SelectedOption;

function build() {
  const quizReset$ = new Subject<void>();
  const currentQuestionIndex$ = new Subject<number>();
  const quiz: any = {
    quizId: 'quiz-a',
    currentQuestionIndex$,
    quizReset$,
    currentQuestionIndex: 0,
    getCurrentQuestionIndex: () => 0,
    updateUserAnswer: jest.fn(),
    questionCorrectness: new Map<number, boolean>(),
    getQuestionsInDisplayOrder: () => [{ questionText: 'Question one' }, { questionText: 'Question two' }]
  };
  const feedback = {
    clearAll: jest.fn(),
    deleteFeedbackForQuestion: jest.fn(),
    getFeedbackForQuestion: jest.fn(() => ({ a: true })),
    republishFeedbackForQuestion: jest.fn(),
    syncFeedbackForQuestion: jest.fn()
  };
  const lock = {
    clearAll: jest.fn(),
    _lockedOptionsMap: new Map<number, Set<number>>(),
    clearLockedOptionsMap: jest.fn(),
    isOptionLocked: jest.fn(() => false),
    lockOption: jest.fn(),
    unlockOption: jest.fn(),
    unlockAllOptionsForQuestion: jest.fn(),
    lockMany: jest.fn(),
    lockQuestion: jest.fn(),
    unlockQuestion: jest.fn(),
    isQuestionLocked: jest.fn(() => false),
    resetLocksForQuestion: jest.fn()
  };
  const persistence = {
    loadState: jest.fn(),
    saveState: jest.fn(),
    clearSessionKeys: jest.fn(),
    clearPerQuestionSessionKey: jest.fn(),
    persistAnswerForResults: jest.fn(),
    recoverAnswersForResults: jest.fn(),
    clearAnswersForResults: jest.fn()
  };
  const nextButton = { setNextButtonState: jest.fn() };
  const idResolver = {
    normalizeQuestionIndex: jest.fn((i: number) => i),
    normalizeOptionId: jest.fn((id: any) => id),
    normalizeStr: jest.fn((s: any) => s),
    normalizeIdx: jest.fn((i: number) => i),
    coerceToBoolean: jest.fn((v: any) => !!v),
    buildCanonicalSelectionSnapshot: jest.fn((): any[] => []),
    canonicalizeSelectionsForQuestion: jest.fn((_i: number, s: any[]) => s),
    overlaySelectedByIdentity: jest.fn((c: any[]) => c)
  };
  const crud = {
    syncSelectionState: jest.fn(), addOption: jest.fn(), removeOption: jest.fn(), setSelectedOption: jest.fn(), setSelectedOptions: jest.fn(),
    setSelectedOptionsForQuestion: jest.fn(), setSelectionsForQuestion: jest.fn(), selectOption: jest.fn(), addSelectedOptionIndex: jest.fn(),
    removeSelectedOptionIndex: jest.fn(), addSelection: jest.fn(), updateSelectionState: jest.fn(), updateSelectedOptions: jest.fn()
  };
  const evaluation = {
    areAllCorrectAnswersSelected: jest.fn(() => true),
    isMultiAnswerQuestion: jest.fn(() => false),
    isQuestionComplete: jest.fn(() => true),
    isQuestionResolvedCorrectly: jest.fn(() => true),
    getResolutionStatus: jest.fn(() => ({ status: 'x' }))
  };
  const verdicts = { checkAnswer: jest.fn(), verdictFor: jest.fn() };
  const resolution = {
    markMultiAnswerComplete: jest.fn(),
    markQuestionResolved: jest.fn(),
    markMultiAnswerPerfect: jest.fn(),
    clearAnswerStateAt: jest.fn()
  };

  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      SelectedOptionService,
      { provide: QuizService, useValue: quiz },
      { provide: NextButtonStateService, useValue: nextButton },
      { provide: OptionIdResolverService, useValue: idResolver },
      { provide: OptionLockStateService, useValue: lock },
      { provide: OptionFeedbackStateService, useValue: feedback },
      { provide: AnswerEvaluationService, useValue: evaluation },
      { provide: SelectionPersistenceService, useValue: persistence },
      { provide: SelectionCrudService, useValue: crud },
      { provide: QuestionVerdictService, useValue: verdicts },
      { provide: QuestionResolutionStateService, useValue: resolution }
    ]
  });
  const svc = TestBed.inject(SelectedOptionService);
  const sound = TestBed.inject(SoundPlayerService);
  return { svc, quiz, feedback, lock, persistence, nextButton, idResolver, crud, evaluation, verdicts, resolution, sound };
}

type Built = ReturnType<typeof build>;

function populate(b: Built): void {
  const { svc } = b;
  const o1 = O(1, 'A');
  const o2 = O(2, 'B', { questionIndex: 1 });
  svc.selectedOptionsMap.set(0, [o1]);
  svc.selectedOptionsMap.set(1, [o2]);
  svc.selectedOptionsMapSig.set(new Map(svc.selectedOptionsMap));
  svc.rawSelectionsMap.set(0, [{ optionId: 1, text: 'A' }]);
  svc.rawSelectionsMap.set(1, [{ optionId: 2, text: 'B' }]);
  svc._selectionHistory.set(0, [o1]);
  svc._selectionHistory.set(1, [o2]);
  svc._refreshBackup.set(0, [o1]);
  svc.captureRevisitDisplay(0, ['A']);
  svc.captureRevisitDisplay(1, ['B']);
  svc.uiSelectedTextsSig.set(new Map([[0, new Set(['a'])]]));
  svc.selectedOption = [o1];
  svc.selectedOptionSig.set([o1]);
  svc.isOptionSelectedSig.set(true);
  svc.isAnsweredSig.set(true);
  svc.selectedOptionIndices = { 0: [1], 1: [2] };
  svc.optionSnapshotByQuestion.set(0, [o1 as any]);
  svc.optionSnapshotByQuestion.set(1, [o2 as any]);
  svc.clickConfirmedDotStatus.set(0, 'correct');
  svc.lastClickedCorrectByQuestion.set(0, true);
  svc.lastClickedOption = o1;
  svc.currentQuestionType = QuestionType.SingleAnswer;
  sessionStorage.setItem(SK_SEL_Q + 0, '[1]');
  sessionStorage.setItem(SK_SEL_Q + 1, '[2]');
  sessionStorage.setItem(SK_DISPLAY_MODE + 0, 'x');
  sessionStorage.setItem(SK_DOT_CONFIRMED + 0, 'correct');
  sessionStorage.setItem('keepMe', '1');
}

/** What is empty / false after the call, as a sorted list of names; what each collaborator was asked; which storage keys vanished. */
function observe(b: Built, action: () => void) {
  const { svc } = b;
  const removedLocal: string[] = [];
  const removedSession: string[] = [];
  const realLocal = Storage.prototype.removeItem;
  Storage.prototype.removeItem = function (this: Storage, key: string) {
    (this === localStorage ? removedLocal : removedSession).push(key);
    return realLocal.call(this, key);
  };
  const resetSounds = jest.spyOn(b.sound, 'resetAuthorizedVerdictSounds');
  const stopCues = jest.spyOn(b.sound, 'stopCues');
  try {
    action();
  } finally {
    Storage.prototype.removeItem = realLocal;
  }
  const cleared: string[] = [];
  const check = (name: string, empty: boolean) => empty && cleared.push(name);
  check('selectedOptionsMap', svc.selectedOptionsMap.size === 0);
  check('selectedOptionsMapSig', svc.selectedOptionsMapSig().size === 0);
  check('rawSelectionsMap', svc.rawSelectionsMap.size === 0);
  check('_selectionHistory', svc._selectionHistory.size === 0);
  check('_refreshBackup', svc._refreshBackup.size === 0);
  check('revisitDisplay', !svc.hasRevisitDisplay(0) && !svc.hasRevisitDisplay(1));
  check('uiSelectedTextsSig', svc.uiSelectedTextsSig().size === 0);
  check('selectedOption', svc.selectedOption.length === 0);
  check('selectedOptionSig', svc.selectedOptionSig().length === 0);
  check('isOptionSelectedSig', svc.isOptionSelectedSig() === false);
  check('isAnsweredSig', svc.isAnsweredSig() === false);
  check('selectedOptionIndices', Object.keys(svc.selectedOptionIndices).length === 0);
  check('optionSnapshotByQuestion', svc.optionSnapshotByQuestion.size === 0);
  check('clickConfirmedDotStatus', svc.clickConfirmedDotStatus.size === 0);
  check('lastClickedCorrectByQuestion', svc.lastClickedCorrectByQuestion.size === 0);
  check('lastClickedOption', svc.lastClickedOption === null);
  // per-question removal: question 0 is gone while question 1 is still there (the whole map is not empty, so "cleared" cannot show it)
  const q0Only: string[] = [];
  const only = (name: string, has: (i: number) => boolean) => !has(0) && has(1) && q0Only.push(name);
  only('selectedOptionsMap', (i) => svc.selectedOptionsMap.has(i));
  only('selectedOptionsMapSig', (i) => svc.selectedOptionsMapSig().has(i));
  only('rawSelectionsMap', (i) => svc.rawSelectionsMap.has(i));
  only('_selectionHistory', (i) => svc._selectionHistory.has(i));
  only('_refreshBackup', (i) => svc._refreshBackup.has(i));
  only('revisitDisplay', (i) => svc.hasRevisitDisplay(i));
  only('optionSnapshotByQuestion', (i) => svc.optionSnapshotByQuestion.has(i));
  only('selectedOptionIndices', (i) => i in svc.selectedOptionIndices);
  const calls = (name: string, fn: jest.Mock) => fn.mock.calls.map((c) => `${name}(${c.map((x: unknown) => JSON.stringify(x)).join(',')})`);
  return {
    cleared: cleared.sort(),
    q0Only: q0Only.sort(),
    calls: [
      ...calls('feedback.clearAll', b.feedback.clearAll),
      ...calls('feedback.deleteFeedbackForQuestion', b.feedback.deleteFeedbackForQuestion),
      ...calls('lock.clearAll', b.lock.clearAll),
      ...calls('lock.clearLockedOptionsMap', b.lock.clearLockedOptionsMap),
      ...calls('lock.unlockAllOptionsForQuestion', b.lock.unlockAllOptionsForQuestion),
      ...calls('persistence.clearSessionKeys', b.persistence.clearSessionKeys),
      ...calls('persistence.clearPerQuestionSessionKey', b.persistence.clearPerQuestionSessionKey),
      ...calls('persistence.clearAnswersForResults', b.persistence.clearAnswersForResults),
      ...calls('resolution.clearAnswerStateAt', b.resolution.clearAnswerStateAt),
      ...(resetSounds.mock.calls.length ? ['sound.resetAuthorizedVerdictSounds'] : []),
      ...(stopCues.mock.calls.length ? ['sound.stopCues'] : [])
    ],
    removedLocal: removedLocal.sort(),
    removedSession: removedSession.sort(),
    sessionLeft: Object.keys(sessionStorage).sort()
  };
}

const EXPECTED_RESET_MATRIX: Record<string, { cleared: string[]; q0Only: string[]; calls: string[]; removedLocal: string[]; removedSession: string[] }> = {
  clearState: {
    cleared: ['_selectionHistory', 'isAnsweredSig', 'isOptionSelectedSig', 'optionSnapshotByQuestion', 'rawSelectionsMap', 'revisitDisplay', 'selectedOption', 'selectedOptionIndices', 'selectedOptionsMap', 'selectedOptionsMapSig', 'uiSelectedTextsSig'],
    q0Only: [],
    calls: ['feedback.clearAll()', 'lock.clearAll()', 'persistence.clearSessionKeys()', 'sound.resetAuthorizedVerdictSounds'],
    removedLocal: [],
    removedSession: ['displayMode_0', 'sel_Q0', 'sel_Q1']
  },
  clearAllSelectionsForQuiz: {
    cleared: ['isAnsweredSig', 'isOptionSelectedSig', 'optionSnapshotByQuestion', 'rawSelectionsMap', 'selectedOption', 'selectedOptionIndices', 'selectedOptionSig', 'selectedOptionsMap'],
    q0Only: [],
    calls: ['feedback.clearAll()', 'lock.clearAll()', 'persistence.clearAnswersForResults()'],
    removedLocal: ['currentQuestionIndex', 'quizState_quiz-a', 'savedQuestionIndex', 'selectedOptionsMap', 'selectedOptions_quiz-a', 'userAnswers'],
    removedSession: []
  },
  resetAllOptions: {
    cleared: ['_selectionHistory', 'isAnsweredSig', 'isOptionSelectedSig', 'optionSnapshotByQuestion', 'rawSelectionsMap', 'revisitDisplay', 'selectedOption', 'selectedOptionIndices', 'selectedOptionSig', 'selectedOptionsMap', 'selectedOptionsMapSig', 'uiSelectedTextsSig'],
    q0Only: [],
    calls: ['feedback.clearAll()', 'lock.clearAll()', 'persistence.clearSessionKeys()', 'sound.resetAuthorizedVerdictSounds'],
    removedLocal: [],
    removedSession: ['displayMode_0', 'sel_Q0', 'sel_Q1']
  },
  resetSelectionState: {
    cleared: ['isOptionSelectedSig', 'selectedOption', 'selectedOptionSig', 'selectedOptionsMap'],
    q0Only: [],
    calls: [],
    removedLocal: [],
    removedSession: []
  },
  resetAllStates: {
    cleared: ['selectedOptionsMap'],
    q0Only: [],
    calls: ['lock.clearLockedOptionsMap()'],
    removedLocal: [],
    removedSession: []
  },
  clearSelectionsForQuestion0: {
    cleared: ['_refreshBackup'],
    q0Only: ['_selectionHistory', 'optionSnapshotByQuestion', 'selectedOptionsMap', 'selectedOptionsMapSig'],
    calls: ['feedback.deleteFeedbackForQuestion(0)', 'lock.clearLockedOptionsMap(0)', 'lock.unlockAllOptionsForQuestion(0)', 'persistence.clearPerQuestionSessionKey(0)', 'resolution.clearAnswerStateAt(0)'],
    removedLocal: [],
    removedSession: []
  },
  clearSelectionsForQuestion0Preserve: {
    cleared: ['_refreshBackup'],
    q0Only: ['optionSnapshotByQuestion', 'selectedOptionsMap', 'selectedOptionsMapSig'],
    calls: ['feedback.deleteFeedbackForQuestion(0)', 'lock.clearLockedOptionsMap(0)', 'lock.unlockAllOptionsForQuestion(0)', 'persistence.clearPerQuestionSessionKey(0)', 'resolution.clearAnswerStateAt(0)'],
    removedLocal: [],
    removedSession: []
  },
  clearSelectedOptionSingle: {
    cleared: ['selectedOption', 'selectedOptionSig'],
    q0Only: ['optionSnapshotByQuestion'],
    calls: ['feedback.deleteFeedbackForQuestion(0)'],
    removedLocal: [],
    removedSession: []
  },
  clearSelectedOptionMulti: {
    cleared: [],
    q0Only: ['optionSnapshotByQuestion', 'selectedOptionsMap'],
    calls: ['feedback.deleteFeedbackForQuestion(0)'],
    removedLocal: [],
    removedSession: []
  },
  clearOptions: {
    cleared: ['optionSnapshotByQuestion', 'selectedOptionSig'],
    q0Only: [],
    calls: ['feedback.clearAll()'],
    removedLocal: [],
    removedSession: []
  },
  clearSelection: {
    cleared: ['isOptionSelectedSig'],
    q0Only: [],
    calls: [],
    removedLocal: [],
    removedSession: []
  },
  deselectOption: {
    cleared: ['isOptionSelectedSig', 'selectedOptionSig'],
    q0Only: [],
    calls: [],
    removedLocal: [],
    removedSession: []
  },
  quizResetEmission: {
    cleared: ['_selectionHistory', 'isAnsweredSig', 'isOptionSelectedSig', 'optionSnapshotByQuestion', 'rawSelectionsMap', 'revisitDisplay', 'selectedOption', 'selectedOptionIndices', 'selectedOptionSig', 'selectedOptionsMap', 'selectedOptionsMapSig', 'uiSelectedTextsSig'],
    q0Only: [],
    calls: ['feedback.clearAll()', 'lock.clearAll()', 'persistence.clearSessionKeys()', 'sound.resetAuthorizedVerdictSounds'],
    removedLocal: [],
    removedSession: ['displayMode_0', 'sel_Q0', 'sel_Q1']
  },
};

const MATRIX: Record<string, (b: Built) => void> = {
  clearState: (b) => b.svc.clearState(),
  clearAllSelectionsForQuiz: (b) => b.svc.clearAllSelectionsForQuiz('quiz-a'),
  resetAllOptions: (b) => b.svc.resetAllOptions(),
  resetSelectionState: (b) => b.svc.resetSelectionState(),
  resetAllStates: (b) => b.svc.resetAllStates(),
  clearSelectionsForQuestion0: (b) => b.svc.clearSelectionsForQuestion(0),
  clearSelectionsForQuestion0Preserve: (b) => b.svc.clearSelectionsForQuestion(0, true),
  clearSelectedOptionSingle: (b) => b.svc.clearSelectedOption(),
  clearSelectedOptionMulti: (b) => {
    b.svc.currentQuestionType = QuestionType.MultipleAnswer;
    b.svc.clearSelectedOption();
  },
  clearOptions: (b) => b.svc.clearOptions(),
  clearSelection: (b) => b.svc.clearSelection(),
  deselectOption: (b) => b.svc.deselectOption(),
  quizResetEmission: (b) => b.quiz.quizReset$.next()
};

describe('SelectedOptionService characterization: the reset family (what each method clears TODAY)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  for (const [name, action] of Object.entries(MATRIX)) {
    it(name + ': exactly the recorded effects (state cleared, collaborators asked, storage keys removed)', () => {
      const b = build();
      populate(b);
      jest.clearAllMocks();
      const seen = observe(b, () => action(b));
      const want = EXPECTED_RESET_MATRIX[name];
      expect(seen.cleared).toEqual(want.cleared);
      expect(seen.q0Only).toEqual(want.q0Only);
      expect(seen.calls).toEqual(want.calls);
      expect(seen.removedLocal).toEqual(want.removedLocal);
      expect(seen.removedSession).toEqual(want.removedSession);
    });
  }

  it('NOTE (documented, not endorsed): clearState leaves the in-memory dot maps, the refresh backup, lastClickedOption and selectedOptionSig; resetAllOptions (and so a quiz reset) additionally clears selectedOptionSig; none of the reset methods touches the dot maps', () => {
    for (const name of ['clearState', 'clearAllSelectionsForQuiz', 'resetAllOptions', 'quizResetEmission']) {
      const kept = ['clickConfirmedDotStatus', 'lastClickedCorrectByQuestion', 'lastClickedOption'];
      for (const k of kept) expect(EXPECTED_RESET_MATRIX[name].cleared).not.toContain(k);
    }
    expect(EXPECTED_RESET_MATRIX['clearState'].cleared).not.toContain('selectedOptionSig');
    expect(EXPECTED_RESET_MATRIX['resetAllOptions'].cleared).toContain('selectedOptionSig');
  });
});

describe('SelectedOptionService characterization: getSelectedOptionsForQuestion merge precedence', () => {
  beforeEach(() => sessionStorage.clear());
  const texts = (list: SelectedOption[]) => list.map((o) => `${o.optionId}:${o.text}:${o.selected}`);

  it('durable sessionStorage wins and the in-memory map / backup are NOT consulted while it has entries', () => {
    const b = build();
    sessionStorage.setItem(SK_SEL_Q + 0, JSON.stringify([O(1, 'stored')]));
    b.svc.selectedOptionsMap.set(0, [O(2, 'memory')]);
    b.svc._refreshBackup.set(0, [O(3, 'backup')]);
    expect(texts(b.svc.getSelectedOptionsForQuestion(0))).toEqual(['1:stored:true']);
  });

  it('history entries that were highlighted AND showed their icon are unioned in as selected:false, never duplicating a stored entry', () => {
    const b = build();
    sessionStorage.setItem(SK_SEL_Q + 0, JSON.stringify([O(1, 'stored')]));
    b.svc._selectionHistory.set(0, [
      O(1, 'stored', { highlight: true, showIcon: true }), // same composite key: not added twice
      O(2, 'earlier', { highlight: true, showIcon: true }),
      O(3, 'no icon', { highlight: true, showIcon: false }), // skipped
      O(4, 'not highlighted', { highlight: false, showIcon: true }) // skipped
    ]);
    expect(texts(b.svc.getSelectedOptionsForQuestion(0))).toEqual(['1:stored:true', '2:earlier:false']);
  });

  it('with nothing stored: the refresh backup first, then the live map OVERRIDES entries with the same composite key', () => {
    const b = build();
    b.svc._refreshBackup.set(0, [O(1, 'old backup'), O(2, 'only backup')]);
    b.svc.selectedOptionsMap.set(0, [O(1, 'live')]);
    expect(texts(b.svc.getSelectedOptionsForQuestion(0))).toEqual(['1:live:true', '2:only backup:true']);
  });

  it('history is NOT used when nothing is stored, and unparsable storage falls back to memory', () => {
    const b = build();
    b.svc._selectionHistory.set(0, [O(9, 'h', { highlight: true, showIcon: true })]);
    sessionStorage.setItem(SK_SEL_Q + 0, '{not json');
    b.svc.selectedOptionsMap.set(0, [O(5, 'memory')]);
    expect(texts(b.svc.getSelectedOptionsForQuestion(0))).toEqual(['5:memory:true']);
    expect(b.svc.getSelectedOptionsForQuestion(7)).toEqual([]);
  });
});

describe('SelectedOptionService characterization: commitSelections', () => {
  beforeEach(() => sessionStorage.clear());

  it('stores canonical COPIES, republishes the map signal, syncs feedback, recomputes answered state, records the user answer and the raw selections', () => {
    const b = build();
    const picked = [O(10, 'A'), O(11, 'B')];
    b.idResolver.buildCanonicalSelectionSnapshot.mockReturnValue(picked as any);
    const out = b.svc.commitSelections(0, picked);
    expect(out).toEqual(picked);
    expect(out[0]).not.toBe(picked[0]); // new identity
    expect(b.svc.selectedOptionsMap.get(0)).toEqual(picked);
    expect([...b.svc.selectedOptionsMapSig().keys()]).toEqual([0]);
    expect(b.feedback.syncFeedbackForQuestion).toHaveBeenCalledWith(0, picked, 0, false);
    expect(b.svc.isAnsweredSig()).toBe(true);
    expect(b.quiz.updateUserAnswer).toHaveBeenCalledWith(0, [10, 11]);
    expect(b.svc.rawSelectionsMap.get(0)).toEqual([
      { optionId: 10, text: 'A' },
      { optionId: 11, text: 'B' }
    ]);
  });

  it('an empty commit deletes the question from the map, the snapshot and the raw selections', () => {
    const b = build();
    b.svc.selectedOptionsMap.set(0, [O(1, 'A')]);
    b.svc.optionSnapshotByQuestion.set(0, [O(1, 'A') as any]);
    b.svc.rawSelectionsMap.set(0, [{ optionId: 1, text: 'A' }]);
    expect(b.svc.commitSelections(0, [])).toEqual([]);
    expect(b.svc.selectedOptionsMap.has(0)).toBe(false);
    expect(b.svc.optionSnapshotByQuestion.has(0)).toBe(false);
    expect(b.svc.rawSelectionsMap.has(0)).toBe(false);
  });

  it('an invalid index commits nothing', () => {
    const b = build();
    expect(b.svc.commitSelections(-1, [O(1, 'A')])).toEqual([]);
    expect(b.svc.commitSelections(NaN as any, [O(1, 'A')])).toEqual([]);
    expect(b.svc.selectedOptionsMap.size).toBe(0);
  });
});

describe('SelectedOptionService characterization: evaluateNextButtonStateForQuestion (runs in a microtask)', () => {
  beforeEach(() => sessionStorage.clear());
  const flush = () => Promise.resolve();

  it('single answer: answered, selected and Next enabled', async () => {
    const b = build();
    b.svc.evaluateNextButtonStateForQuestion(0, false);
    expect(b.nextButton.setNextButtonState).not.toHaveBeenCalled(); // deferred
    await flush();
    expect(b.svc.isAnsweredSig()).toBe(true);
    expect(b.svc.isOptionSelectedSig()).toBe(true);
    expect(b.nextButton.setNextButtonState).toHaveBeenCalledWith(true);
  });

  it('multi answer follows whether anything is selected', async () => {
    const b = build();
    b.svc.evaluateNextButtonStateForQuestion(0, true);
    await flush();
    expect([b.svc.isAnsweredSig(), b.svc.isOptionSelectedSig()]).toEqual([false, false]);
    expect(b.nextButton.setNextButtonState).toHaveBeenLastCalledWith(false);
    b.svc.selectedOptionsMap.set(0, [O(1, 'A')]);
    b.svc.evaluateNextButtonStateForQuestion(0, true);
    await flush();
    expect([b.svc.isAnsweredSig(), b.svc.isOptionSelectedSig()]).toEqual([true, true]);
    expect(b.nextButton.setNextButtonState).toHaveBeenLastCalledWith(true);
  });

  it('allowEmptySelection: answered and Next enabled even with nothing selected', async () => {
    const b = build();
    b.svc.evaluateNextButtonStateForQuestion(0, true, true);
    await flush();
    expect([b.svc.isAnsweredSig(), b.svc.isOptionSelectedSig()]).toEqual([true, false]);
    expect(b.nextButton.setNextButtonState).toHaveBeenLastCalledWith(true);
  });
});

describe('SelectedOptionService characterization: revisit display, history and answered state', () => {
  beforeEach(() => sessionStorage.clear());

  it('captureRevisitDisplay normalizes (trim + lowercase), drops empties, and an all-empty capture records nothing', () => {
    const b = build();
    b.svc.captureRevisitDisplay(0, [' Alpha ', 'BETA', '', '   ']);
    expect([...(b.svc.getRevisitDisplayTexts(0) ?? [])]).toEqual(['alpha', 'beta']);
    expect(b.svc.hasRevisitDisplay(0)).toBe(true);
    expect(b.svc.wasTextSelectedOnLastVisit(0, ' ALPHA')).toBe(true);
    expect(b.svc.wasTextSelectedOnLastVisit(0, 'gamma')).toBe(false);
    b.svc.captureRevisitDisplay(1, ['', ' ']);
    expect(b.svc.hasRevisitDisplay(1)).toBe(false);
    expect(b.svc.getRevisitDisplayTexts(1)).toBeUndefined();
  });

  it('a later capture REPLACES the set; an empty later capture leaves the earlier one', () => {
    const b = build();
    b.svc.captureRevisitDisplay(0, ['a']);
    b.svc.captureRevisitDisplay(0, ['b']);
    expect([...(b.svc.getRevisitDisplayTexts(0) ?? [])]).toEqual(['b']);
    b.svc.captureRevisitDisplay(0, []);
    expect([...(b.svc.getRevisitDisplayTexts(0) ?? [])]).toEqual(['b']);
  });

  it('history texts: only selected / highlighted / icon-showing entries with text; wasOptionSelectedForQuestion matches any history entry by normalized text', () => {
    const b = build();
    b.svc.addToSelectionHistory(0, [
      O(1, 'Picked', { selected: true }),
      O(2, 'Lit', { selected: false, highlight: true }),
      O(3, 'Icon', { selected: false, showIcon: true }),
      O(4, 'Never', { selected: false, highlight: false, showIcon: false })
    ]);
    expect(b.svc.getSelectionHistoryTextsForQuestion(0)).toEqual(['Picked', 'Lit', 'Icon']);
    expect(b.svc.wasOptionSelectedForQuestion(0, ' never ')).toBe(true); // matches by history membership, not by flags
    expect(b.svc.wasOptionSelectedForQuestion(0, 'absent')).toBe(false);
    expect(b.svc.getSelectionHistoryTextsForQuestion(5)).toEqual([]);
  });

  it('isQuestionAnswered counts the live map OR the refresh backup; setAnswered persists only on change (or force)', () => {
    const b = build();
    expect(b.svc.isQuestionAnswered(0)).toBe(false);
    b.svc._refreshBackup.set(0, [O(1, 'A')]);
    expect(b.svc.isQuestionAnswered(0)).toBe(true);
    const set = jest.spyOn(Storage.prototype, 'setItem');
    b.svc.setAnswered(false); // unchanged
    expect(set).not.toHaveBeenCalledWith('isAnswered', expect.anything());
    b.svc.setAnswered(true);
    expect(set).toHaveBeenCalledWith('isAnswered', 'true');
    set.mockClear();
    b.svc.setAnswered(true); // unchanged
    expect(set).not.toHaveBeenCalled();
    b.svc.setAnswered(true, true); // forced
    expect(set).toHaveBeenCalledWith('isAnswered', 'true');
    set.mockRestore();
  });

  it('updateAnsweredState: resolves the index from the argument, the options payload, then the current question, and ignores an empty snapshot', () => {
    const b = build();
    b.idResolver.buildCanonicalSelectionSnapshot.mockReturnValue([O(1, 'A')] as any);
    b.svc.updateAnsweredState([], 3);
    expect(b.idResolver.buildCanonicalSelectionSnapshot).toHaveBeenLastCalledWith(3, b.svc.selectedOptionsMap, b.quiz);
    b.svc.updateAnsweredState([O(1, 'A', { questionIndex: 2 })]);
    expect(b.idResolver.buildCanonicalSelectionSnapshot).toHaveBeenLastCalledWith(2, b.svc.selectedOptionsMap, b.quiz);
    b.svc.updateAnsweredState([]);
    expect(b.idResolver.buildCanonicalSelectionSnapshot).toHaveBeenLastCalledWith(0, b.svc.selectedOptionsMap, b.quiz); // current question
    b.svc.isAnsweredSig.set(true);
    b.idResolver.buildCanonicalSelectionSnapshot.mockReturnValue([]);
    b.svc.updateAnsweredState([], 1);
    expect(b.svc.isAnsweredSig()).toBe(true); // an empty snapshot leaves it alone
  });
});

describe('SelectedOptionService characterization: the verdict path (credit, multi-completion, cues, retry)', () => {
  beforeEach(() => sessionStorage.clear());
  const RESOLVED_MULTI = { status: 'resolved', correct: true, correctOptionTexts: ['Alpha', 'Beta'] };

  function arm(b: Built, verdictState: any, checkResult: any) {
    (b.quiz as any).scoringService = { creditResolvedQuestion: jest.fn() };
    b.verdicts.checkAnswer.mockReturnValue(of(checkResult));
    b.verdicts.verdictFor.mockReturnValue(verdictState);
    const play = jest.spyOn(b.sound, 'playAuthorizedVerdict').mockImplementation(() => undefined);
    const heard = jest.spyOn(b.sound, 'markVerdictHeard');
    return { play, heard, credit: (b.quiz as any).scoringService.creditResolvedQuestion as jest.Mock };
  }
  const VERDICT = { phase: 'resolved', selectedVerdicts: new Map([['alpha', true]]), selectedOptionTexts: ['alpha'] };

  it('a LIVE selection: checks the normalized texts under the display identity, credits a resolved-correct answer, and sounds the cue', () => {
    const b = build();
    const { play, credit } = arm(b, VERDICT, { status: 'resolved', correct: true, correctOptionTexts: ['Alpha'] });
    b.svc.setUiSelectedTextsForQuestion(0, [' Alpha '], 'user');
    expect(b.verdicts.checkAnswer).toHaveBeenCalledWith('quiz-a', 'Question one', ['alpha']);
    expect(credit).toHaveBeenCalledWith('quiz-a', 'Question one');
    expect(play).toHaveBeenCalledTimes(1);
    expect(play.mock.calls[0].slice(0, 2)).toEqual(['quiz-a::question one::alpha', true]);
  });

  it('a RESTORED / republished selection ("sync"): still checked and credited, but silent and recorded as heard', () => {
    const b = build();
    const { play, heard, credit } = arm(b, VERDICT, { status: 'resolved', correct: true, correctOptionTexts: ['Alpha'] });
    b.svc.setUiSelectedTextsForQuestion(0, ['Alpha'], 'sync');
    expect(b.verdicts.checkAnswer).toHaveBeenCalledTimes(1);
    expect(credit).toHaveBeenCalledTimes(1);
    expect(play).not.toHaveBeenCalled();
    expect(heard).toHaveBeenCalledWith('quiz-a::question one::alpha');
  });

  it('an unchanged republish after the click is a no-op (one submission), and a fresh empty render submits nothing', () => {
    const b = build();
    arm(b, VERDICT, { status: 'resolved', correct: false, correctOptionTexts: ['Beta'] });
    b.svc.setUiSelectedTextsForQuestion(0, ['Alpha'], 'user');
    b.svc.setUiSelectedTextsForQuestion(0, ['Alpha'], 'sync');
    expect(b.verdicts.checkAnswer).toHaveBeenCalledTimes(1);
    b.svc.setUiSelectedTextsForQuestion(1, [], 'sync');
    expect(b.verdicts.checkAnswer).toHaveBeenCalledTimes(1);
    b.svc.setUiSelectedTextsForQuestion(0, [], 'user'); // deselecting back to empty IS a change and submits
    expect(b.verdicts.checkAnswer).toHaveBeenCalledTimes(2);
  });

  it('a wrong answer is not credited', () => {
    const b = build();
    const { credit } = arm(b, VERDICT, { status: 'resolved', correct: false, correctOptionTexts: ['Beta'] });
    b.svc.setUiSelectedTextsForQuestion(0, ['Alpha'], 'user');
    expect(credit).not.toHaveBeenCalled();
  });

  it('a resolved MULTI-answer question is marked complete and resolved; perfect only if no wrong option was picked', () => {
    const b = build();
    arm(b, VERDICT, RESOLVED_MULTI);
    b.svc.setUiSelectedTextsForQuestion(0, ['Alpha', 'Beta'], 'user');
    expect(b.resolution.markMultiAnswerComplete).toHaveBeenCalledWith(0);
    expect(b.resolution.markQuestionResolved).toHaveBeenCalledWith(0);
    expect(b.resolution.markMultiAnswerPerfect).toHaveBeenCalledWith(0);
    jest.clearAllMocks();
    arm(b, VERDICT, RESOLVED_MULTI);
    b.svc.setUiSelectedTextsForQuestion(1, ['Alpha', 'Wrong'], 'user');
    expect(b.resolution.markMultiAnswerComplete).toHaveBeenCalledWith(1);
    expect(b.resolution.markMultiAnswerPerfect).not.toHaveBeenCalled();
  });

  it('a single-answer resolution marks no multi-answer state', () => {
    const b = build();
    arm(b, VERDICT, { status: 'resolved', correct: true, correctOptionTexts: ['Alpha'] });
    b.svc.setUiSelectedTextsForQuestion(0, ['Alpha'], 'user');
    expect(b.resolution.markMultiAnswerComplete).not.toHaveBeenCalled();
  });

  it('retryVerdict: only from the error phase, resubmits the failed selection, and the retry is AUDIBLE', () => {
    const b = build();
    const { play } = arm(b, { phase: 'error', selectedOptionTexts: ['alpha'], selectedVerdicts: new Map() }, { status: 'resolved', correct: true, correctOptionTexts: ['Alpha'] });
    expect(b.svc.retryVerdict(0)).toBe(true);
    expect(b.verdicts.checkAnswer).toHaveBeenCalledWith('quiz-a', 'Question one', ['alpha']);
    b.verdicts.verdictFor.mockReturnValue(VERDICT);
    expect(b.svc.retryVerdict(0)).toBe(false); // not in the error phase
    expect(play).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything()); // the error-phase verdict has nothing judged
  });

  it('leaving a question stops the cues; a full clearState resets the heard set', () => {
    const b = build();
    const stop = jest.spyOn(b.sound, 'stopCues');
    const reset = jest.spyOn(b.sound, 'resetAuthorizedVerdictSounds');
    (b.quiz.currentQuestionIndex$ as Subject<number>).next(1);
    expect(stop).toHaveBeenCalled();
    b.svc.clearState();
    expect(reset).toHaveBeenCalled();
  });

  it('uiSelectedTextsForQuestion returns the normalized set or an empty one', () => {
    const b = build();
    arm(b, VERDICT, { status: 'resolved', correct: false, correctOptionTexts: [] });
    b.svc.setUiSelectedTextsForQuestion(0, [' Alpha'], 'user');
    expect([...b.svc.uiSelectedTextsForQuestion(0)]).toEqual(['alpha']);
    expect(b.svc.uiSelectedTextsForQuestion(9).size).toBe(0);
  });
});

describe('SelectedOptionService characterization: public API surface', () => {
  const surface = () => {
    const svc = build().svc as any;
    const proto = Object.getOwnPropertyNames(SelectedOptionService.prototype).filter((n) => n !== 'constructor');
    return { methods: proto.sort(), fields: Object.getOwnPropertyNames(svc).sort() };
  };

  // Each refactoring phase that removes or moves a member updates these two lists on purpose, in the same commit, so an accidental removal fails here.
  const METHODS = [
    '_lockedOptionsMap',
    'addOption',
    'addSelectedOptionIndex',
    'addSelection',
    'addToSelectionHistory',
    'applyAuthorizedMultiCompletion',
    'areAllCorrectAnswersSelected',
    'buildCanonicalSelectionSnapshot',
    'captureRevisitDisplay',
    'clearAllSelectionsForQuiz',
    'clearAnswersForResults',
    'clearOptions',
    'clearOtherSelections',
    'clearRefreshBackup',
    'clearRevisitDisplay',
    'clearSelectedOption',
    'clearSelection',
    'clearSelectionsForQuestion',
    'clearState',
    'commitSelections',
    'deselectOption',
    'ensureBucket',
    'evaluateNextButtonStateForQuestion',
    'getAnsweredState',
    'getCurrentOptionSelectedState',
    'getFallbackQuestionIndex',
    'getFeedbackForQuestion',
    'getRefreshBackup',
    'getResolutionStatus',
    'getRevisitDisplayTexts',
    'getSelectedOptionIndices',
    'getSelectedOptions',
    'getSelectedOptionsForQuestion',
    'getSelectedOptionsForQuestion$',
    'getSelectionHistoryTextsForQuestion',
    'hasRefreshBackup',
    'hasRevisitDisplay',
    'isExistingAttemptLoad',
    'isMultiAnswerQuestion',
    'isNextButtonEnabled',
    'isOptionCurrentlySelected',
    'isOptionLocked',
    'isOptionSelected$',
    'isQuestionAnswered',
    'isQuestionComplete',
    'isQuestionLocked',
    'isQuestionResolvedCorrectly',
    'isSelectedOption',
    'loadState',
    'lockMany',
    'lockOption',
    'lockQuestion',
    'overlaySelectedByIdentity',
    'persistAnswerForResults',
    'playAuthorizedSelectionSounds',
    'reapplySelectionForQuestion',
    'recoverAnswersForResults',
    'removeOption',
    'removeSelectedOptionIndex',
    'republishFeedbackForQuestion',
    'resetAllOptions',
    'resetAllStates',
    'resetLocksForQuestion',
    'resetOptionState',
    'resetSelectionState',
    'resolveDisplayIndexByText',
    'resolveEffectiveQuestionIndex',
    'retryVerdict',
    'saveState',
    'selectOption',
    'setAnswered',
    'setAnsweredState',
    'setNextButtonEnabled',
    'setOptionSelected',
    'setSelectedOption',
    'setSelectedOptions',
    'setSelectedOptionsForQuestion',
    'setSelectionsForQuestion',
    'setUiSelectedTextsForQuestion',
    'storeQuestion',
    'submitToVerdictService',
    'syncFeedbackForQuestion',
    'syncSelectionState',
    'uiSelectedTextsForQuestion',
    'unlockAllOptionsForQuestion',
    'unlockOption',
    'unlockQuestion',
    'updateAnsweredState',
    'updateSelectedOptions',
    'updateSelectionState',
    'wasOptionSelectedForQuestion',
    'wasTextSelectedOnLastVisit'
  ];
  const FIELDS = [
    '_questionCache',
    '_refreshBackup',
    '_revisitDisplayByQuestion',
    '_selectionHistory',
    'answerEval',
    'answered$',
    'clickConfirmedDotStatus',
    'currentQuestionType',
    'feedbackState',
    'finalResultStore',
    'idResolver',
    'isAnswered$',
    'isAnsweredSig',
    'isNextButtonEnabled$',
    'isNextButtonEnabledSig',
    'isOptionSelectedSig',
    'lastClickedCorrectByQuestion',
    'lastClickedOption',
    'lockState',
    'nextButtonStateService',
    'optionSnapshotByQuestion',
    'persistence',
    'progression',
    'questionText$',
    'questionTextSig',
    'quizService',
    'rawSelectionsMap',
    'resolutionState',
    'scoring',
    'selectedOption',
    'selectedOption$',
    'selectedOptionExplanation$',
    'selectedOptionExplanationSig',
    'selectedOptionIndices',
    'selectedOptionSig',
    'selectedOptionsMap',
    'selectedOptionsMap$',
    'selectedOptionsMapSig',
    'selectionCrud',
    'sound',
    'stopTimer$',
    'stopTimerEmitted',
    'uiSelectedTextsSig',
    'verdicts'
  ];

  it('methods and accessors (prototype)', () => {
    expect(surface().methods).toEqual(METHODS);
  });

  it('fields (instance, including the injected collaborators)', () => {
    expect(surface().fields).toEqual(FIELDS);
  });
});
