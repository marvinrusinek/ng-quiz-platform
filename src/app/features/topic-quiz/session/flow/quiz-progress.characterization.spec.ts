import { signal } from '@angular/core';

import { QuizComponent } from '../pages/quiz/quiz.component';
import { QuizSetupRouteService } from './quiz-setup-route.service';
import { QuizSetupService } from './quiz-setup.service';
import { QuizProgress } from '../state/quiz-progress';

/**
 * Characterization of the quiz PROGRESS state (the answered-question set that drives the percentage, the percentage itself, and the three
 * sessionStorage keys), written against the implementation BEFORE it is extracted and re-run unchanged afterwards. The scenarios never
 * change; only the ADAPTER below (how a fake host/component carries the progress state) follows the implementation.
 *
 * This set is NOT QuizStateService._answeredQuestionIndices (the explanation-gating set); the two stay separate on purpose.
 */

// ── adapter ──────────────────────────────────────────────────────────────────────────────────────
function progressState(): Record<string, any> {
  return { progressTracker: new QuizProgress() };
}
const answered = (h: any): number[] => h.progressTracker.indices();
const percent = (h: any): number => h.progressTracker.percent();
const addAnswered = (h: any, i: number): void => h.progressTracker.add(i);
function seed(h: any, indices: number[], pct: number): void {
  for (const i of indices) h.progressTracker.add(i);
  h.progressTracker.percent.set(pct);
}
// ─────────────────────────────────────────────────────────────────────────────────────────────────

const KEYS = ['quizProgress', 'quizProgressQuizId', 'answeredQuestionIndices'];
const stored = () => KEYS.map((k) => sessionStorage.getItem(k));

const setupProto: any = QuizSetupService.prototype;
const routeProto: any = QuizSetupRouteService.prototype;
const comp: any = QuizComponent.prototype;

function componentThis(total: number, liveIdx: number | undefined, map = new Map<number, unknown[]>()) {
  const self: any = {
    ...progressState(),
    totalCount: total,
    quizId: () => 'quiz-A',
    cdRef: { markForCheck: jest.fn() },
    quizService: { currentQuestionIndex: liveIdx },
    selectedOptionService: { selectedOptionsMap: map }
  };
  self.updateProgressValue = comp.updateProgressValue;
  return self;
}

beforeEach(() => sessionStorage.clear());
afterEach(() => jest.useRealTimers());

describe('progress: updateProgressValue (percentage + persistence)', () => {
  it('partial answers: 3 of 10 is 30 and the three keys carry percent, quiz id and the indices in insertion order', () => {
    const self = componentThis(10, 0);
    for (const i of [4, 0, 2]) addAnswered(self, i);
    self.updateProgressValue();
    expect(percent(self)).toBe(30);
    expect(stored()).toEqual(['30', 'quiz-A', '[4,0,2]']);
    expect(self.cdRef.markForCheck).toHaveBeenCalledTimes(1);
  });

  it('rounds like Math.round: 1 of 3 is 33, 2 of 3 is 67', () => {
    const self = componentThis(3, 0);
    addAnswered(self, 0);
    self.updateProgressValue();
    expect(percent(self)).toBe(33);
    addAnswered(self, 1);
    self.updateProgressValue();
    expect(percent(self)).toBe(67);
  });

  it('an unknown total (0) changes nothing and writes nothing, but still asks for a check', () => {
    const self = componentThis(0, 0);
    seed(self, [1], 10);
    self.updateProgressValue();
    expect(percent(self)).toBe(10);
    expect(stored()).toEqual([null, null, null]);
    expect(self.cdRef.markForCheck).toHaveBeenCalledTimes(1);
  });
});

describe('progress: markQuestionAnswered', () => {
  it('the quiz service live index wins over the passed index', () => {
    const self = componentThis(10, 6);
    comp.markQuestionAnswered.call(self, 2);
    expect(answered(self)).toEqual([6]);
    expect(percent(self)).toBe(10);
  });

  it('a negative or missing live index falls back to the passed index (a timed-out question counts with no selection)', () => {
    const a = componentThis(10, -1);
    comp.markQuestionAnswered.call(a, 3);
    expect(answered(a)).toEqual([3]);
    const b = componentThis(10, undefined);
    comp.markQuestionAnswered.call(b, 5);
    expect(answered(b)).toEqual([5]);
  });

  it('merges every question that has a committed selection, ignoring empty and negative entries; shuffled indices count the same', () => {
    const map = new Map<number, unknown[]>([[7, ['x']], [1, []], [-1, ['y']], [3, ['a', 'b']]]);
    const self = componentThis(10, 7, map);
    comp.markQuestionAnswered.call(self, 7);
    expect(answered(self).sort((x, y) => x - y)).toEqual([3, 7]);
    expect(percent(self)).toBe(20);
    expect(stored()[0]).toBe('20');
  });

  it('a throwing selection map is swallowed and the percentage is still recomputed', () => {
    const map: any = new Map();
    map[Symbol.iterator] = () => {
      throw new Error('boom');
    };
    const self = componentThis(4, 1, map);
    expect(() => comp.markQuestionAnswered.call(self, 1)).not.toThrow();
    expect(percent(self)).toBe(25);
  });
});

describe('progress: restore on (re)load', () => {
  const restoreDots = (host: any, statuses: Array<[number, string]>, total: number) => {
    host.totalQuestions = () => total;
    setupProto.restoreAnsweredFromDotStatus.call(
      { selectedOptionService: { clickConfirmedDotStatus: new Map(statuses) } },
      host
    );
  };
  const restoreSaved = (host: any, fresh: boolean) => setupProto.restoreSavedProgress.call({}, host, fresh);
  const hostFor = (quizId = 'quiz-A') => ({ ...progressState(), quizId: () => quizId, totalQuestions: () => 10 });

  it('seeds from confirmed dot status: only correct and wrong count, percent set only when something is answered', () => {
    const h: any = hostFor();
    restoreDots(h, [[0, 'correct'], [1, 'wrong'], [2, 'pending'], [3, 'timed-out']], 10);
    expect(answered(h)).toEqual([0, 1]);
    expect(percent(h)).toBe(20);
    const empty: any = hostFor();
    restoreDots(empty, [[2, 'pending']], 10);
    expect(answered(empty)).toEqual([]);
    expect(percent(empty)).toBe(0);
  });

  it('restores the saved percent and indices for the same quiz when nothing is set yet and the start is not fresh', () => {
    sessionStorage.setItem('quizProgressQuizId', 'quiz-A');
    sessionStorage.setItem('quizProgress', '40');
    sessionStorage.setItem('answeredQuestionIndices', '[3,0,2,1]');
    const h: any = hostFor();
    restoreSaved(h, false);
    expect(percent(h)).toBe(40);
    expect(answered(h)).toEqual([3, 0, 2, 1]);
  });

  it('does not restore for another quiz, for a fresh start from Results, or when a percent is already set', () => {
    const arm = () => {
      sessionStorage.setItem('quizProgressQuizId', 'quiz-A');
      sessionStorage.setItem('quizProgress', '40');
      sessionStorage.setItem('answeredQuestionIndices', '[0,1]');
    };
    arm();
    const other: any = hostFor('quiz-B');
    restoreSaved(other, false);
    expect([percent(other), answered(other)]).toEqual([0, []]);
    const fresh: any = hostFor();
    restoreSaved(fresh, true);
    expect([percent(fresh), answered(fresh)]).toEqual([0, []]);
    const already: any = hostFor();
    seed(already, [9], 10);
    restoreSaved(already, false);
    expect([percent(already), answered(already)]).toEqual([10, [9]]);
  });

  it('a garbage saved percent is not applied, but the saved indices still are', () => {
    sessionStorage.setItem('quizProgressQuizId', 'quiz-A');
    sessionStorage.setItem('quizProgress', 'abc');
    sessionStorage.setItem('answeredQuestionIndices', '[1]');
    const a: any = hostFor();
    restoreSaved(a, false);
    expect([percent(a), answered(a)]).toEqual([0, [1]]); // the gate is the raw string being truthy: a garbage percent is skipped but the indices still restore
  });

  it('corrupt saved indices are swallowed after the percent was already restored', () => {
    sessionStorage.setItem('quizProgressQuizId', 'quiz-A');
    sessionStorage.setItem('quizProgress', '50');
    sessionStorage.setItem('answeredQuestionIndices', '{not json');
    const h: any = hostFor();
    expect(() => restoreSaved(h, false)).not.toThrow();
    expect(percent(h)).toBe(50);
    expect(answered(h)).toEqual([]);
  });

  it('sequence: dot-status seeding runs first, so a non-zero percent blocks the saved-progress restore', () => {
    sessionStorage.setItem('quizProgressQuizId', 'quiz-A');
    sessionStorage.setItem('quizProgress', '90');
    sessionStorage.setItem('answeredQuestionIndices', '[0,1,2,3,4,5,6,7,8]');
    const h: any = hostFor();
    restoreDots(h, [[0, 'correct']], 10);
    restoreSaved(h, false);
    expect([percent(h), answered(h)]).toEqual([10, [0]]);
  });
});

describe('progress: resets', () => {
  const resetFake = (host: any) => ({
    quizResetService: { performRestartServiceResets: jest.fn() },
    dotStatusService: { clearAllMaps: jest.fn() },
    quizPersistence: { clearClickConfirmedDotStatus: jest.fn(), clearAllPersistedDotStatus: jest.fn() },
    selectedOptionService: {
      lastClickedCorectByQuestion: undefined,
      lastClickedCorrectByQuestion: new Map(),
      clearRefreshBackup: jest.fn(),
      clearState: jest.fn()
    },
    host
  });
  const armStorage = () => {
    for (const k of KEYS) sessionStorage.setItem(k, 'x');
  };

  it('fresh start from Results clears the set, the percent and the three keys', () => {
    const h: any = { ...progressState(), quizId: () => 'quiz-A', totalQuestions: () => 10 };
    seed(h, [0, 1], 20);
    armStorage();
    setupProto.performFreshStartReset.call(resetFake(h), h);
    expect([percent(h), answered(h), stored()]).toEqual([0, [], [null, null, null]]);
  });

  it('the stale-progress clear after a fresh start resets only the percent and leaves the set (as it always did)', () => {
    const h: any = { ...progressState(), quizId: () => 'quiz-A', totalQuestions: () => 10, currentQuestionIndex: () => 0 };
    seed(h, [0, 1], 20);
    const self = {
      readFreshFromResults: () => false,
      performFreshStartReset: jest.fn(),
      quizResetService: { clearStaleProgressAndDotStateForFreshStart: () => true }
    };
    expect(setupProto.applyFreshStartHandling.call(self, h)).toBe(false);
    expect([percent(h), answered(h)]).toEqual([0, [0, 1]]);
  });

  it('the deferred fresh-start clear waits 150 ms, then clears set and percent and asks for a check', () => {
    jest.useFakeTimers();
    const h: any = { ...progressState(), cdRef: { markForCheck: jest.fn() } };
    seed(h, [4], 10);
    setupProto.scheduleFreshStartClear.call({}, h);
    jest.advanceTimersByTime(149);
    expect([percent(h), answered(h)]).toEqual([10, [4]]);
    jest.advanceTimersByTime(1);
    expect([percent(h), answered(h)]).toEqual([0, []]);
    expect(h.cdRef.markForCheck).toHaveBeenCalledTimes(1);
  });

  it('Restart clears the set, the percent and the three keys, and navigates to question 1', async () => {
    const h: any = {
      ...progressState(),
      quizId: () => 'quiz-A',
      totalQuestions: () => 10,
      quizQuestionComponent: () => undefined,
      currentQuestionIndex: { set: jest.fn() },
      questionsArray: () => [],
      cdRef: { markForCheck: jest.fn() }
    };
    seed(h, [0, 1, 2], 30);
    armStorage();
    const navigate = jest.fn(() => Promise.resolve(true));
    const self: any = {
      quizResetService: { performRestartServiceResets: jest.fn(), applyPostRestartState: jest.fn() },
      dotStatusService: { clearAllMaps: jest.fn() },
      timerService: { stopTimer: jest.fn() },
      quizPersistence: { clearClickConfirmedDotStatus: jest.fn() },
      quizStateService: {
        _hasUserInteracted: new Set(),
        _answeredQuestionIndices: new Set([1]),
        _clickedInSession: new Set(),
        persistInteractionState: jest.fn()
      },
      quizService: { questions: [] },
      router: { navigate }
    };
    setupProto.restartQuiz.call(self, h);
    expect([percent(h), answered(h), stored()]).toEqual([0, [], [null, null, null]]);
    expect(self.quizStateService._answeredQuestionIndices.size).toBe(0); // the SEPARATE explanation-gating set is cleared too
    expect(navigate).toHaveBeenCalledWith(['/quiz/question', 'quiz-A', 1]);
  });

  it('a quiz switch resets only the percent and leaves the answered set (as it always did)', () => {
    const setter = () => ({ set: jest.fn() });
    const h: any = {
      ...progressState(),
      questionsArray: setter(),
      currentQuestion: setter(),
      optionsToDisplaySig: setter(),
      combinedQuestionData: setter(),
      questionToDisplaySig: setter(),
      explanationToDisplay: setter(),
      currentQuestionIndex: setter(),
      navigatingToResults: setter(),
      isQuizLoaded: setter(),
      isQuizDataLoaded: setter(),
      totalQuestions: setter(),
      quizId: setter()
    };
    seed(h, [2], 10);
    routeProto.resetComponentStateForQuizSwitch.call({ quizService: { setQuizId: jest.fn() } }, h, 'quiz-B');
    expect([percent(h), answered(h)]).toEqual([0, [2]]);
  });

  it('a route change to another quiz id resets only the percent (before the rest of the handler runs)', async () => {
    const fn = (v: unknown) => Object.assign(() => v, { set: jest.fn() });
    const h: any = { ...progressState(), quizId: fn('quiz-A'), totalQuestions: fn(10) };
    seed(h, [2], 10);
    const self: any = {
      dotStatusService: { clearAllMaps: jest.fn() },
      quizPersistence: { clearClickConfirmedDotStatus: jest.fn() },
      quizStateService: { reset: jest.fn() }
    };
    const params = { get: (k: string) => (k === 'quizId' ? 'quiz-B' : '3') } as any;
    await routeProto.handleParamMapChange.call(self, h, params).catch(() => undefined);
    expect([percent(h), answered(h)]).toEqual([0, [2]]);
    expect(self.quizStateService.reset).toHaveBeenCalledTimes(1);
  });
});

describe('progress: instances are independent', () => {
  it('two hosts never share the answered set or the percent', () => {
    const a: any = progressState();
    const b: any = progressState();
    seed(a, [1, 2], 20);
    expect([percent(b), answered(b)]).toEqual([0, []]);
  });
});
