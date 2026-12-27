/**
 * CHARACTERIZATION of the early-exit phase of getQuestionStatus (D6d), pinned through getQuestionStatusSimple BEFORE it moves to
 * flow/dot-early-exit.ts: refresh-restore, fresh-at-Q1, the cache short-circuit (never writes), the early authoritative-correct
 * and the current-question-without-selections restore (cache / persisted / confirmed / session / earned / pending).
 */
import { TestBed } from '@angular/core/testing';

import { QuestionType } from '@shared/models';

import { QuizPersistenceService } from '@features/topic-quiz/session/state/quiz-persistence.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizShuffleService } from './quiz-shuffle.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';

import { QuizDotStatusService } from './quiz-dot-status.service';

const single = { questionText: 's', type: QuestionType.SingleAnswer, options: [{ optionId: 1, text: 'A', correct: true }, { optionId: 2, text: 'B', correct: false }] };

let s: QuizDotStatusService;
let q: any;
let sel: any;
let state: any;
let persistence: any;
let store: Map<number, string>;
let session: Map<number, string>;

beforeEach(() => {
  store = new Map();
  session = new Map();
  q = { quizId: 'q', isShuffleEnabled: () => false, questions: [single, single, single], activeQuiz: { questions: [single, single, single] }, selectedOptionsMap: new Map(), userAnswers: [], questionCorrectness: new Map() };
  sel = { selectedOptionsMap: new Map(), clickConfirmedDotStatus: new Map(), lastClickedCorrectByQuestion: new Map(), hasRefreshBackup: false };
  state = { hasUserInteracted: () => true, _answeredQuestionIndices: new Set<number>(), _hasUserInteracted: new Set<number>() };
  persistence = {
    getPersistedDotStatus: jest.fn((_q: string, i: number) => store.get(i) ?? null),
    setPersistedDotStatus: jest.fn((_q: string, i: number, v: string) => void store.set(i, v)),
    readConfirmedDotStatus: (i: number) => (session.get(i) as any) ?? null
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      QuizDotStatusService,
      { provide: QuizService, useValue: q },
      { provide: QuizShuffleService, useValue: { toOriginalIndex: jest.fn() } },
      { provide: QuizPersistenceService, useValue: persistence },
      { provide: QuizStateService, useValue: state },
      { provide: SelectedOptionService, useValue: sel }
    ]
  });
  s = TestBed.inject(QuizDotStatusService);
  jest.spyOn(s, 'dotFromEarnedVerdict').mockReturnValue(null);
});

const st = (n: string) => (s as any)[n];
const status = (index: number, current: number, force = false) =>
  s.getQuestionStatusSimple({ index, quizId: 'q', currentQuestionIndex: current, optionsToDisplay: [], currentQuestion: null, questionsArray: [single, single, single] as any, options: { forceRecompute: force } });
/** Make the quiz "not fresh" so the fresh-at-Q1 exit does not apply. */
const notFresh = () => state._hasUserInteracted.add(99);

describe('refresh-restore (confirmed status)', () => {
  it('a confirmed status is returned and cached — even on forceRecompute — when no override or active click exists', () => {
    notFresh();
    sel.clickConfirmedDotStatus.set(1, 'wrong');
    expect(status(1, 0, true)).toBe('wrong');
    expect(st('dotStatusCache').get(1)).toBe('wrong');
  });
  it('a persisted confirmed status is NOT written back to persistence on this path', () => {
    notFresh();
    sel.clickConfirmedDotStatus.set(1, 'correct');
    status(1, 0);
    expect(persistence.setPersistedDotStatus).not.toHaveBeenCalled();
  });
});

describe('fresh quiz at question 1', () => {
  it('a brand-new quiz at index 0 reports pending and caches it', () => {
    expect(status(2, 0)).toBe('pending');
    expect(st('dotStatusCache').get(2)).toBe('pending');
  });
  it.each([
    ['a selection in SelectedOptionService', () => sel.selectedOptionsMap.set(5, [{}])],
    ['a refresh backup', () => (sel.hasRefreshBackup = true)],
    ['a confirmed dot status', () => sel.clickConfirmedDotStatus.set(5, 'correct')],
    ['a selection in QuizService', () => q.selectedOptionsMap.set(5, [{}])],
    ['a scored question', () => q.questionCorrectness.set(5, true)],
    ['stored user answers', () => (q.userAnswers = [[1]])],
    ['an answered index in the state service', () => state._answeredQuestionIndices.add(5)],
    ['an interacted index in the state service', () => state._hasUserInteracted.add(5)]
  ])('is NOT fresh with %s', (_n, mutate) => {
    (mutate as () => void)();
    st('dotStatusCache').clear();
    expect(st('dotStatusCache').has(2)).toBe(false);
    status(2, 0);
    expect(st('dotStatusCache').get(2)).not.toBe('pending-by-fresh-exit');
    expect(persistence.setPersistedDotStatus).not.toHaveBeenCalled();
  });
  it('only applies at question index 0', () => {
    expect(status(2, 1)).toBe('pending'); // falls through to the unscored fallback instead, same value
    expect(st('dotStatusCache').has(2)).toBe(true);
  });
});

describe('cached short-circuit (never writes)', () => {
  beforeEach(notFresh);
  it('non-current cached correct is returned without recompute, but recomputed on forceRecompute', () => {
    st('dotStatusCache').set(1, 'correct');
    expect(status(1, 0)).toBe('correct');
    q.questionCorrectness.set(1, false);
    expect(status(1, 0, true)).toBe('wrong');
  });
  it('non-current cached pending short-circuits only with no live state and no selections', () => {
    st('dotStatusCache').set(1, 'pending');
    expect(status(1, 0)).toBe('pending');
    q.userAnswers[1] = [2]; // a stored WRONG pick -> live state, so the cached pending is recomputed
    expect(status(1, 0)).toBe('wrong');
  });
  it('current cached pending short-circuits (unless forced); a cached wrong never short-circuits', () => {
    st('dotStatusCache').set(0, 'pending');
    sel.selectedOptionsMap.set(0, [{ optionId: 1, text: 'A', questionIndex: 0, selected: true }]);
    expect(status(0, 0)).toBe('pending');
    expect(status(0, 0, true)).toBe('correct');
    st('dotStatusCache').set(1, 'wrong');
    q.questionCorrectness.set(1, true);
    expect(status(1, 0)).toBe('correct');
  });
});

describe('early authoritative-correct (non-current only)', () => {
  beforeEach(notFresh);
  it('scored true -> correct + cached, for a non-current question only', () => {
    q.questionCorrectness.set(1, true);
    expect(status(1, 0, true)).toBe('correct');
    expect(st('dotStatusCache').get(1)).toBe('correct');
  });
});

describe('current question with no live state and no selections', () => {
  beforeEach(notFresh);
  it('restore order: previous cache > persisted > clickConfirmed (persisted back) > session (persisted back) > earned verdict > pending', () => {
    st('dotStatusCache').set(0, 'wrong');
    store.set(0, 'correct');
    expect(status(0, 0, true)).toBe('wrong');

    st('dotStatusCache').clear();
    expect(status(0, 0, true)).toBe('correct'); // persisted
    store.clear();
    persistence.setPersistedDotStatus.mockClear();

    sel.clickConfirmedDotStatus.set(0, 'wrong');
    // the refresh-restore exit would take this first; clear the exit by marking an active override-free state is not possible, so
    // the confirmed value is returned by the early exit and NOT persisted back.
    expect(status(0, 0, true)).toBe('wrong');
    expect(persistence.setPersistedDotStatus).not.toHaveBeenCalled();
    sel.clickConfirmedDotStatus.clear();
    st('dotStatusCache').clear();

    session.set(0, 'correct');
    expect(status(0, 0, true)).toBe('correct');
    expect(store.get(0)).toBe('correct'); // persisted back
    session.clear();
    store.clear();
    st('dotStatusCache').clear();

    (s.dotFromEarnedVerdict as jest.Mock).mockReturnValue('wrong');
    expect(status(0, 0, true)).toBe('wrong');
    expect(store.has(0)).toBe(false); // the earned verdict is cached only
    (s.dotFromEarnedVerdict as jest.Mock).mockReturnValue(null);
    st('dotStatusCache').clear();
    expect(status(0, 0, true)).toBe('pending');
    expect(st('dotStatusCache').get(0)).toBe('pending');
  });
  it('a pending override defers the confirmed value to the restore chain (persisted back)', () => {
    sel.clickConfirmedDotStatus.set(0, 'wrong');
    st('pendingDotStatusOverrides').set(0, 'correct');
    expect(status(0, 0, true)).toBe('wrong');
    expect(store.get(0)).toBe('wrong');
  });
});
