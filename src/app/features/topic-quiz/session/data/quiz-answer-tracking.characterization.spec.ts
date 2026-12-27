/**
 * CHARACTERIZATION of answer tracking (userAnswers / answers / multipleAnswer and updateUserAnswer, checkIfAnsweredCorrectly,
 * updateAnswersForOption), written BEFORE the state and logic move out of QuizService. Pins persistence, reset ordering,
 * scoring isolation, shuffle handling and resolved-answer behavior through the public QuizService surface, so the move can
 * prove it changed nothing. Quirks are named as such.
 */
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';

import type { Option, QuizQuestion } from '@shared/models';
import { SK_USER_ANSWERS } from '@shared/constants/session-keys';

import { QuizService } from './quiz.service';

const opt = (optionId: number, text: string, correct = false): Option => ({ optionId, text, correct }) as Option;
const SINGLE = {
  questionText: 'Q1',
  options: [opt(1, 'a', true), opt(2, 'b'), opt(3, 'c')]
} as QuizQuestion;
const MULTI = {
  questionText: 'Q2',
  options: [opt(11, 'x', true), opt(12, 'y', true), opt(13, 'z')]
} as QuizQuestion;

// jsdom has no structuredClone
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function boot(seed: Record<string, string> = {}) {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('_shuffleCacheV2', '1');
  for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => null } }, params: of({}) } }
    ]
  });
  const svc = TestBed.inject(QuizService);
  svc.questions = [clone(SINGLE), clone(MULTI)];
  return svc;
}
// the transient answer fields now live on the tracker (QuizAnswerEvaluationService)
const tracker = (svc: QuizService) => (svc as any).answerEvaluation;
const stored = () => JSON.parse(localStorage.getItem(SK_USER_ANSWERS) ?? 'null');

describe('answer tracking — userAnswers persistence and restore', () => {
  it('starts empty, and restores the stored answers at construction', () => {
    expect(boot().userAnswers).toEqual([]);
    expect(boot({ [SK_USER_ANSWERS]: JSON.stringify([[1], [11, 12]]) }).userAnswers).toEqual([[1], [11, 12]]);
  });

  it('a corrupt stored value falls back to empty (and is logged), never throws', () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(boot({ [SK_USER_ANSWERS]: '{not json' }).userAnswers).toEqual([]);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('updateUserAnswer records the ids at the question index and persists the WHOLE array', () => {
    const svc = boot();
    svc.updateUserAnswer(1, [11, 12]);
    expect(svc.userAnswers[1]).toEqual([11, 12]);
    expect(stored()[1]).toEqual([11, 12]);
    svc.updateUserAnswer(0, [2]);
    expect(stored()).toEqual([[2], [11, 12]]);
  });

  it('QUIRK (pinned, not endorsed): updateAnswersForOption records the ids in memory but does NOT persist them', () => {
    const svc = boot();
    svc.setCurrentQuestionIndex(0);
    svc.updateAnswersForOption(opt(2, 'b'));
    expect(svc.userAnswers[0]).toEqual([2]);
    expect(localStorage.getItem(SK_USER_ANSWERS)).toBeNull();
  });

  it('updateAnswersForOption adds an option once (by optionId) and keeps the ids in sync', () => {
    const svc = boot();
    svc.setCurrentQuestionIndex(0);
    svc.updateAnswersForOption(opt(2, 'b'));
    svc.updateAnswersForOption(opt(2, 'b'));
    svc.updateAnswersForOption(opt(3, 'c'));
    expect(tracker(svc).answers.map((a: any) => a.optionId)).toEqual([2, 3]);
    expect(svc.userAnswers[0]).toEqual([2, 3]);
  });
});

describe('answer tracking — resolved answers and correctness', () => {
  it('updateUserAnswer resolves the ids to the question\'s own option objects', () => {
    const svc = boot();
    svc.updateUserAnswer(1, [12]);
    expect(tracker(svc).answers.map((a: any) => a.text)).toEqual(['y']);
  });

  it('with shuffle OFF it re-checks correctness right away; with shuffle ON it does not', () => {
    const off = boot();
    const checkOff = jest.spyOn(off, 'checkIfAnsweredCorrectly').mockResolvedValue(true);
    off.updateUserAnswer(0, [1]);
    expect(checkOff).toHaveBeenCalledWith(0);

    const on = boot({ checkedShuffle: 'true' });
    const checkOn = jest.spyOn(on, 'checkIfAnsweredCorrectly').mockResolvedValue(true);
    on.updateUserAnswer(0, [1]);
    expect(checkOn).not.toHaveBeenCalled();
  });

  it('single answer: the correct id is correct, a wrong id is not; multipleAnswer stays false', async () => {
    const svc = boot();
    svc.userAnswers = [[1]];
    expect(await svc.checkIfAnsweredCorrectly(0)).toBe(true);
    expect(tracker(svc).multipleAnswer).toBe(false);
    svc.userAnswers = [[2]];
    expect(await svc.checkIfAnsweredCorrectly(0)).toBe(false);
  });

  it('multi answer: it needs EVERY correct option, and multipleAnswer becomes true', async () => {
    const svc = boot();
    svc.userAnswers = [[], [11]];
    expect(await svc.checkIfAnsweredCorrectly(1)).toBe(false);
    expect(tracker(svc).multipleAnswer).toBe(true);
    svc.userAnswers = [[], [11, 12]];
    expect(await svc.checkIfAnsweredCorrectly(1)).toBe(true);
    expect(tracker(svc).answers.map((a: any) => a.optionId)).toEqual([11, 12]);
  });

  it('with no index it checks the CURRENT question', async () => {
    const svc = boot();
    svc.setCurrentQuestionIndex(1);
    svc.userAnswers = [[], [11, 12]];
    expect(await svc.checkIfAnsweredCorrectly()).toBe(true);
  });

  it('an unknown question answers false and leaves multipleAnswer and answers untouched', async () => {
    const svc = boot();
    tracker(svc).multipleAnswer = true;
    tracker(svc).answers = [opt(1, 'a')];
    expect(await svc.checkIfAnsweredCorrectly(9)).toBe(false);
    expect(tracker(svc).multipleAnswer).toBe(true);
    expect(tracker(svc).answers).toHaveLength(1);
  });

  it('checking correctness NEVER changes the score (credit comes only from the authorized verdict)', async () => {
    const svc = boot();
    const before = svc.scoringService.scoreSig();
    svc.userAnswers = [[1]];
    await svc.checkIfAnsweredCorrectly(0);
    svc.updateUserAnswer(0, [1]);
    expect(svc.scoringService.scoreSig()).toBe(before);
  });
});

describe('answer tracking — reset ordering', () => {
  it('assigning [] (what the intro and nav-sync do) replaces the in-memory answers without touching storage', () => {
    const svc = boot();
    svc.updateUserAnswer(0, [1]);
    svc.userAnswers = [];
    expect(svc.userAnswers).toEqual([]);
    expect(stored()).toEqual([[1]]);
  });

  it('resetAll (Restart / leave) empties the answers AND removes the stored copy', () => {
    const svc = boot();
    svc.updateUserAnswer(0, [1]);
    svc.resetAll();
    expect(svc.userAnswers).toEqual([]);
    expect(localStorage.getItem(SK_USER_ANSWERS)).toBeNull();
  });

  it('resetQuizSessionState empties the in-memory answers as well', () => {
    const svc = boot();
    svc.updateUserAnswer(0, [1]);
    svc.resetQuizSessionState();
    expect(svc.userAnswers).toEqual([]);
  });
});
