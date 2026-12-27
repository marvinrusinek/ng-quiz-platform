/**
 * CHARACTERIZATION of the compound writes callers perform on QuizDotStatusService's five collections (D4). Written against the
 * public collections BEFORE they are made private; the same expectations then run through the intent methods.
 */
import { TestBed } from '@angular/core/testing';

import { QuizPersistenceService } from '@features/topic-quiz/session/state/quiz-persistence.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizShuffleService } from './quiz-shuffle.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';

import { QuizDotStatusService } from './quiz-dot-status.service';

let s: QuizDotStatusService;
const st = (name: string) => (s as any)[name];

beforeEach(() => {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      QuizDotStatusService,
      { provide: QuizService, useValue: { quizId: 'q', isShuffleEnabled: () => false, questions: [], activeQuiz: { questions: [] }, selectedOptionsMap: new Map(), userAnswers: [] } },
      { provide: QuizShuffleService, useValue: { toOriginalIndex: jest.fn() } },
      { provide: QuizPersistenceService, useValue: { readConfirmedDotStatus: (i: number) => { const v = sessionStorage.getItem('dot_confirmed_' + i); return v === 'correct' || v === 'wrong' ? v : null; }, getPersistedDotStatus: () => null, setPersistedDotStatus: jest.fn() } },
      { provide: QuizStateService, useValue: { hasUserInteracted: () => false, _answeredQuestionIndices: new Set(), _hasUserInteracted: new Set() } },
      { provide: SelectedOptionService, useValue: { selectedOptionsMap: new Map(), clickConfirmedDotStatus: new Map(), lastClickedCorrectByQuestion: new Map(), hasRefreshBackup: false } }
    ]
  });
  s = TestBed.inject(QuizDotStatusService);
});

describe('dot state intents', () => {
  it('a click verdict sets the active click, the pending override AND the cache', () => {
    (s as any).recordClickStatus(2, 'wrong');
    expect(st('activeDotClickStatus').get(2)).toBe('wrong');
    expect(st('pendingDotStatusOverrides').get(2)).toBe('wrong');
    expect(st('dotStatusCache').get(2)).toBe('wrong');
  });

  it('a pending-correct override sets ONLY the override', () => {
    (s as any).setPendingCorrect(1);
    expect(st('pendingDotStatusOverrides').get(1)).toBe('correct');
    expect(st('dotStatusCache').has(1)).toBe(false);
    expect(st('activeDotClickStatus').has(1)).toBe(false);
  });

  it('an optimistic-correct sets the override and the cache but NOT the active click', () => {
    (s as any).setOptimisticCorrect(3);
    expect(st('pendingDotStatusOverrides').get(3)).toBe('correct');
    expect(st('dotStatusCache').get(3)).toBe('correct');
    expect(st('activeDotClickStatus').has(3)).toBe(false);
  });

  it('settled status precedence: pending override > active click > cache', () => {
    expect((s as any).getSettledStatus(0)).toBeUndefined();
    st('dotStatusCache').set(0, 'wrong');
    expect((s as any).getSettledStatus(0)).toBe('wrong');
    st('activeDotClickStatus').set(0, 'correct');
    expect((s as any).getSettledStatus(0)).toBe('correct');
    st('pendingDotStatusOverrides').set(0, 'wrong');
    expect((s as any).getSettledStatus(0)).toBe('wrong');
  });

  it('clearing the status memos empties cache/override/active click but NOT the timer sets', () => {
    (s as any).recordClickStatus(0, 'correct');
    st('timerExpiredUnanswered').add(1);
    st('timedOutFetForced').add(2);
    (s as any).clearStatusMemos();
    expect(st('dotStatusCache').size + st('pendingDotStatusOverrides').size + st('activeDotClickStatus').size).toBe(0);
    expect(st('timerExpiredUnanswered').has(1)).toBe(true);
    expect(st('timedOutFetForced').has(2)).toBe(true);
  });

  it('timer-expired and timed-out are independent: only clearAllMaps clears both, clearForIndex touches neither', () => {
    (s as any).markTimerExpired(4);
    (s as any).markTimedOut(4);
    expect((s as any).hasTimerExpired(4)).toBe(true);
    expect((s as any).isTimedOut(4)).toBe(true);
    (s as any).clearTimerExpired(4);
    expect((s as any).hasTimerExpired(4)).toBe(false);
    expect((s as any).isTimedOut(4)).toBe(true);
    s.clearForIndex(4);
    expect((s as any).isTimedOut(4)).toBe(true);
    s.clearAllMaps();
    expect((s as any).isTimedOut(4)).toBe(false);
  });

  it('setCachedStatus writes only the cache', () => {
    (s as any).setCachedStatus(5, 'pending');
    expect(st('dotStatusCache').get(5)).toBe('pending');
    expect(st('pendingDotStatusOverrides').has(5)).toBe(false);
  });
});
