/**
 * CHARACTERIZATION of the scored-status decision branches of QuizDotStatusService (D6c), pinned through getQuestionStatusSimple BEFORE they
 * move to flow/dot-scored-evaluation.ts. Each scenario states the facts, the resulting status and which stores were written.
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
const multi = { questionText: 'm', type: QuestionType.MultipleAnswer, options: [{ optionId: 10, text: 'X', correct: true }, { optionId: 11, text: 'Y', correct: false }, { optionId: 12, text: 'Z', correct: true }] };

let s: QuizDotStatusService;
let q: any;
let sel: any;
let persistence: any;
let persistedStore: Map<number, string>;
const sels = (qi: number, ...ids: number[]) =>
  ids.map((optionId) => ({ optionId, text: String.fromCharCode(64 + optionId), questionIndex: qi, selected: true }));

beforeEach(() => {
  persistedStore = new Map();
  q = { quizId: 'q', isShuffleEnabled: () => false, questions: [single, multi], activeQuiz: { questions: [single, multi] }, selectedOptionsMap: new Map(), userAnswers: [], questionCorrectness: new Map(), getDisplayedQuestion: undefined };
  sel = { selectedOptionsMap: new Map(), clickConfirmedDotStatus: new Map(), lastClickedCorrectByQuestion: new Map(), hasRefreshBackup: false };
  persistence = {
    getPersistedDotStatus: jest.fn((_q: string, i: number) => persistedStore.get(i) ?? null),
    setPersistedDotStatus: jest.fn((_q: string, i: number, v: string) => void persistedStore.set(i, v)),
    readConfirmedDotStatus: () => null
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      QuizDotStatusService,
      { provide: QuizService, useValue: q },
      { provide: QuizShuffleService, useValue: { toOriginalIndex: jest.fn() } },
      { provide: QuizPersistenceService, useValue: persistence },
      { provide: QuizStateService, useValue: { hasUserInteracted: () => true, _answeredQuestionIndices: new Set(), _hasUserInteracted: new Set([0, 1]) } },
      { provide: SelectedOptionService, useValue: sel }
    ]
  });
  s = TestBed.inject(QuizDotStatusService);
  jest.spyOn(s, 'dotFromEarnedVerdict').mockReturnValue(null);
});

const status = (index: number, current: number, force = true) =>
  s.getQuestionStatusSimple({ index, quizId: 'q', currentQuestionIndex: current, optionsToDisplay: [], currentQuestion: null, questionsArray: [single, multi] as any, options: { forceRecompute: force } });
const st = (n: string) => (s as any)[n];

describe('scored status — selection driven', () => {
  it('current single question: correct pick -> correct (persisted + cached)', () => {
    sel.selectedOptionsMap.set(0, sels(0, 1));
    expect(status(0, 0)).toBe('correct');
    expect(persistedStore.get(0)).toBe('correct');
    expect(st('dotStatusCache').get(0)).toBe('correct');
  });
  it('current single question: wrong pick -> wrong, but the last click being correct (clickConfirmed) wins', () => {
    sel.selectedOptionsMap.set(0, sels(0, 2));
    expect(status(0, 0)).toBe('wrong');
    sel.clickConfirmedDotStatus.set(0, 'correct');
    persistedStore.clear();
    expect(status(0, 0)).toBe('correct');
  });
  it('current single question: wrong pick but lastClickedCorrect === true -> correct', () => {
    sel.selectedOptionsMap.set(0, sels(0, 2));
    sel.lastClickedCorrectByQuestion.set(0, true);
    expect(status(0, 0)).toBe('correct');
  });
  it('current multi question: partial pick is not correct; all correct picks -> correct (optimistic)', () => {
    sel.selectedOptionsMap.set(1, sels(1, 10));
    expect(status(1, 1)).not.toBe('correct');
    sel.selectedOptionsMap.set(1, sels(1, 10, 12));
    expect(status(1, 1)).toBe('correct');
    expect(persistedStore.get(1)).toBe('correct');
  });
  it('current multi question: an incorrect pick -> wrong', () => {
    sel.selectedOptionsMap.set(1, sels(1, 10, 11));
    expect(status(1, 1)).toBe('wrong');
  });
  it('live multi with an active click status adopts it as pending override + cache + persisted', () => {
    sel.selectedOptionsMap.set(1, sels(1, 10));
    st('activeDotClickStatus').set(1, 'wrong');
    expect(status(1, 1)).toBe('wrong');
    expect(st('pendingDotStatusOverrides').get(1)).toBe('wrong');
    expect(persistedStore.get(1)).toBe('wrong');
  });
  it('current question pending override is persisted and returned', () => {
    sel.selectedOptionsMap.set(0, sels(0, 2));
    st('pendingDotStatusOverrides').set(0, 'correct');
    expect(status(0, 0)).toBe('correct');
    expect(persistedStore.get(0)).toBe('correct');
  });
});

describe('scored status — authoritative / persisted', () => {
  it('questionCorrectness true -> correct even with a wrong pick on screen', () => {
    q.questionCorrectness.set(0, true);
    sel.selectedOptionsMap.set(0, sels(0, 2));
    expect(status(0, 1)).toBe('correct');
  });
  it('NON-current, no selections, scored false -> wrong (persisted)', () => {
    q.questionCorrectness.set(0, false);
    expect(status(0, 1)).toBe('wrong');
    expect(persistedStore.get(0)).toBe('wrong');
  });
  it('NON-current with a persisted correct and live session state -> correct (cached only, no extra persist write)', () => {
    persistedStore.set(0, 'correct');
    q.userAnswers = [[1]];
    persistence.setPersistedDotStatus.mockClear();
    expect(status(0, 1)).toBe('correct');
    expect(persistence.setPersistedDotStatus).not.toHaveBeenCalled();
    expect(st('dotStatusCache').get(0)).toBe('correct');
  });
  it('persisted wrong with a selection that evaluates correct -> correct (evaluation beats the stale local wrong)', () => {
    persistedStore.set(0, 'wrong');
    sel.selectedOptionsMap.set(0, sels(0, 1));
    expect(status(0, 1)).toBe('correct');
  });
});

describe('scored status — unscored fallbacks', () => {
  it('nothing known -> pending', () => {
    expect(status(0, 1)).toBe('pending');
  });
  it('a previous cached correct/wrong is restored when nothing is scored or evaluated', () => {
    st('dotStatusCache').set(0, 'wrong');
    expect(status(0, 1)).toBe('wrong');
  });
  it('persisted status restores when nothing is scored or evaluated', () => {
    persistedStore.set(0, 'wrong');
    expect(status(0, 1)).toBe('wrong');
  });
  it('clickConfirmed restores when nothing else is known', () => {
    sel.clickConfirmedDotStatus.set(0, 'wrong');
    expect(status(0, 1)).toBe('wrong');
  });
  it('the earned verdict is the last resort', () => {
    (s.dotFromEarnedVerdict as jest.Mock).mockReturnValue('correct');
    expect(status(0, 1)).toBe('correct');
  });
});
