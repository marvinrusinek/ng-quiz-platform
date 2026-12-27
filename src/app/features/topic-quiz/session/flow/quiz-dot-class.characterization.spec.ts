/** CHARACTERIZATION of getDotClass's precedence ladders (D6a), pinned through the service BEFORE the decision moves to flow/dot-class.ts. */
import { TestBed } from '@angular/core/testing';

import { QuizPersistenceService } from '@features/topic-quiz/session/state/quiz-persistence.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizShuffleService } from './quiz-shuffle.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';

import { QuizDotStatusService } from './quiz-dot-status.service';

let s: QuizDotStatusService;
let quizService: any;
let selected: any;
let persistence: any;
let quizState: any;
let interacted = false;
const P = { quizId: 'q', optionsToDisplay: [], currentQuestion: null, questionsArray: [] };
const cls = (index: number, current: number) => s.getDotClassSimple({ ...P, index, currentQuestionIndex: current } as any);
const st = (n: string) => (s as any)[n];

beforeEach(() => {
  interacted = false;
  quizService = { quizId: 'q', isShuffleEnabled: () => false, questions: [], activeQuiz: { questions: [] }, selectedOptionsMap: new Map(), userAnswers: [], questionCorrectness: new Map() };
  selected = { selectedOptionsMap: new Map(), clickConfirmedDotStatus: new Map(), lastClickedCorrectByQuestion: new Map(), hasRefreshBackup: false };
  persistence = {
    getPersistedDotStatus: jest.fn(() => null),
    setPersistedDotStatus: jest.fn(),
    readConfirmedDotStatus: (i: number) => { const v = sessionStorage.getItem('dot_confirmed_' + i); return v === 'correct' || v === 'wrong' ? v : null; }
  };
  quizState = { hasUserInteracted: () => interacted, _answeredQuestionIndices: new Set(), _hasUserInteracted: new Set() };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      QuizDotStatusService,
      { provide: QuizService, useValue: quizService },
      { provide: QuizShuffleService, useValue: { toOriginalIndex: jest.fn() } },
      { provide: QuizPersistenceService, useValue: persistence },
      { provide: QuizStateService, useValue: quizState },
      { provide: SelectedOptionService, useValue: selected }
    ]
  });
  s = TestBed.inject(QuizDotStatusService);
  jest.spyOn(s, 'dotFromEarnedVerdict').mockReturnValue(null);
});

describe('getDotClass — CURRENT question ladder', () => {
  it('1. the last clicked verdict wins over everything', () => {
    selected.lastClickedCorrectByQuestion.set(0, false);
    st('activeDotClickStatus').set(0, 'correct');
    expect(cls(0, 0)).toBe('wrong current');
  });
  it('2. then the active click, 3. then the pending override', () => {
    st('activeDotClickStatus').set(0, 'correct');
    st('pendingDotStatusOverrides').set(0, 'wrong');
    expect(cls(0, 0)).toBe('correct current');
    st('activeDotClickStatus').clear();
    expect(cls(0, 0)).toBe('wrong current');
  });
  describe('no interaction recorded (refresh / typed URL)', () => {
    it('4. clickConfirmed, 5. earned verdict, 6. timer-expired -> pending, 7. plain current', () => {
      selected.clickConfirmedDotStatus.set(0, 'correct');
      expect(cls(0, 0)).toBe('correct current');
      selected.clickConfirmedDotStatus.clear();
      (s.dotFromEarnedVerdict as jest.Mock).mockReturnValue('wrong');
      expect(cls(0, 0)).toBe('wrong current');
      (s.dotFromEarnedVerdict as jest.Mock).mockReturnValue(null);
      st('timerExpiredUnanswered').add(0);
      expect(cls(0, 0)).toBe('pending');
      st('timerExpiredUnanswered').clear();
      expect(cls(0, 0)).toBe('current');
    });
    it('the cache and the persisted status are NOT consulted on this path', () => {
      st('dotStatusCache').set(0, 'correct');
      persistence.getPersistedDotStatus.mockReturnValue('correct');
      expect(cls(0, 0)).toBe('current');
    });
  });
  describe('interaction recorded', () => {
    beforeEach(() => { interacted = true; });
    it('4. a non-pending cache wins; a pending cache is skipped', () => {
      st('dotStatusCache').set(0, 'wrong');
      expect(cls(0, 0)).toBe('wrong current');
      st('dotStatusCache').set(0, 'pending');
      expect(cls(0, 0)).toBe('current');
    });
    it('5. persisted correct/wrong, 6. earned verdict, 7. timer-expired -> pending, 8. plain current', () => {
      persistence.getPersistedDotStatus.mockReturnValue('correct');
      expect(cls(0, 0)).toBe('correct current');
      persistence.getPersistedDotStatus.mockReturnValue('pending');
      (s.dotFromEarnedVerdict as jest.Mock).mockReturnValue('wrong');
      expect(cls(0, 0)).toBe('wrong current');
      (s.dotFromEarnedVerdict as jest.Mock).mockReturnValue(null);
      st('timerExpiredUnanswered').add(0);
      expect(cls(0, 0)).toBe('pending');
      st('timerExpiredUnanswered').clear();
      expect(cls(0, 0)).toBe('current');
    });
    it('clickConfirmed is NOT consulted on this path', () => {
      selected.clickConfirmedDotStatus.set(0, 'correct');
      expect(cls(0, 0)).toBe('current');
    });
  });
});

describe('getDotClass — NON-current question ladder', () => {
  it('a timer-expired dot is pending before anything else', () => {
    st('timerExpiredUnanswered').add(1);
    quizService.questionCorrectness.set(1, true);
    expect(cls(1, 0)).toBe('pending');
  });
  it('1. scored correct, 2. persisted correct, 3. clickConfirmed (any), 3b. session value (adopted into the map)', () => {
    quizService.questionCorrectness.set(1, true);
    selected.clickConfirmedDotStatus.set(1, 'wrong');
    expect(cls(1, 0)).toBe('correct');
    quizService.questionCorrectness.clear();
    persistence.getPersistedDotStatus.mockReturnValue('correct');
    expect(cls(1, 0)).toBe('correct');
    persistence.getPersistedDotStatus.mockReturnValue(null);
    expect(cls(1, 0)).toBe('wrong'); // confirmed map
    selected.clickConfirmedDotStatus.clear();
    sessionStorage.setItem('dot_confirmed_1', 'correct');
    try {
      expect(cls(1, 0)).toBe('correct');
      expect(selected.clickConfirmedDotStatus.get(1)).toBe('correct'); // adopted
    } finally {
      sessionStorage.removeItem('dot_confirmed_1');
    }
  });
  it('4. scored wrong / persisted wrong -> wrong, 5. otherwise the status fallback (pending when nothing is known)', () => {
    quizService.questionCorrectness.set(1, false);
    expect(cls(1, 0)).toBe('wrong');
    quizService.questionCorrectness.clear();
    persistence.getPersistedDotStatus.mockReturnValue('wrong');
    expect(cls(1, 0)).toBe('wrong');
    persistence.getPersistedDotStatus.mockReturnValue(null);
    expect(cls(1, 0)).toContain('pending');
  });
});
