/**
 * CHARACTERIZATION of today's shuffle state, written BEFORE it is consolidated
 * (QuizService Phase 7). It pins what the code does now — including the
 * duplicated ownership — so the consolidation can prove it changed nothing a
 * user can observe. A test that documents a quirk says so in its name.
 *
 * State copies today: the on/off flag (QuizService.shuffleEnabledSig AND
 * QuizDataLoaderService.shuffleEnabledSig), the shuffled array
 * (QuizService.shuffledQuestions AND QuizDataLoaderService.shuffledQuestions),
 * both seeded from localStorage `checkedShuffle` / `shuffledQuestions` /
 * `shuffledQuestionsQuizId`.
 */
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';

import type { Quiz, QuizQuestion } from '@shared/models';
import {
  SK_SHUFFLED_QUESTIONS,
  SK_SHUFFLED_QUESTIONS_QUIZ_ID
} from '@shared/constants/session-keys';

import { QuizShuffleService } from '@features/topic-quiz/session/flow/quiz-shuffle.service';
import { QuizDataLoaderService } from './quiz-data-loader.service';
import { QuizService } from './quiz.service';

const q = (text: string): QuizQuestion =>
  ({ questionText: text, options: [{ optionId: 1, text: 'a' }, { optionId: 2, text: 'b' }] }) as QuizQuestion;
const CANONICAL = [q('Q1'), q('Q2'), q('Q3')];
const SHUFFLED = [q('Q3'), q('Q1'), q('Q2')];
const quiz = (id: string): Quiz => ({ quizId: id, questions: CANONICAL }) as unknown as Quiz;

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
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: { get: () => null } }, params: of({}) }
      }
    ]
  });
  return {
    svc: TestBed.inject(QuizService),
    loader: TestBed.inject(QuizDataLoaderService)
  };
}

const texts = (qs: readonly QuizQuestion[]) => qs.map((x) => x.questionText);

describe('shuffle state — boot / restore from localStorage', () => {
  it('starts OFF with no persisted order', () => {
    const { svc, loader } = boot();
    expect(svc.isShuffleEnabled()).toBe(false);
    expect(loader.shouldShuffle()).toBe(false);
    expect(svc.shuffledQuestions).toEqual([]);
  });

  it('restores the flag AND the persisted shuffled order into both owners (the duplicated copies)', () => {
    const { svc, loader } = boot({
      checkedShuffle: 'true',
      [SK_SHUFFLED_QUESTIONS]: JSON.stringify(SHUFFLED),
      [SK_SHUFFLED_QUESTIONS_QUIZ_ID]: 'quiz-a'
    });
    expect(svc.isShuffleEnabled()).toBe(true);
    expect(loader.shouldShuffle()).toBe(true);
    expect(texts(svc.shuffledQuestions)).toEqual(['Q3', 'Q1', 'Q2']);
    // Phase 7b: the loader keeps no copy of the order any more — QuizShuffleService is the single owner.
    expect(texts(TestBed.inject(QuizShuffleService).heldOrder)).toEqual(['Q3', 'Q1', 'Q2']);
  });

  it('a missing _shuffleCacheV2 marker purges the persisted order once and sets the marker', () => {
    localStorage.clear();
    localStorage.setItem('checkedShuffle', 'true');
    localStorage.setItem(SK_SHUFFLED_QUESTIONS, JSON.stringify(SHUFFLED));
    localStorage.setItem(SK_SHUFFLED_QUESTIONS_QUIZ_ID, 'quiz-a');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => null } }, params: of({}) } }]
    });
    const svc = TestBed.inject(QuizService);
    expect(svc.shuffledQuestions).toEqual([]);
    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS)).toBeNull();
    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS_QUIZ_ID)).toBeNull();
    expect(localStorage.getItem('_shuffleCacheV2')).toBe('1');
    // the flag is NOT part of the purge
    expect(svc.isShuffleEnabled()).toBe(true);
  });

  it('a corrupt persisted order falls back to empty instead of throwing', () => {
    const { svc } = boot({ checkedShuffle: 'true', [SK_SHUFFLED_QUESTIONS]: '{not json' });
    expect(svc.shuffledQuestions).toEqual([]);
  });
});

describe('shuffle state — setCheckedShuffle (the intro toggle)', () => {
  it('turning it on clears the persisted order, the in-memory order, the questions, the quiz id, and persists the flag', () => {
    const { svc } = boot({
      [SK_SHUFFLED_QUESTIONS]: JSON.stringify(SHUFFLED),
      [SK_SHUFFLED_QUESTIONS_QUIZ_ID]: 'quiz-a'
    });
    svc.setActiveQuiz(quiz('quiz-a'));
    svc.shuffledQuestions = [...SHUFFLED];

    svc.setCheckedShuffle(true);

    expect(svc.isShuffleEnabled()).toBe(true);
    expect(localStorage.getItem('checkedShuffle')).toBe('true');
    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS)).toBeNull();
    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS_QUIZ_ID)).toBeNull();
    expect(svc.shuffledQuestions).toEqual([]);
    expect(svc.questionsSig()).toEqual([]);
    expect(svc.quizId).toBe('');
  });

  it('turning it off persists "false" and also resets the score', () => {
    const { svc } = boot({ checkedShuffle: 'true' });
    const reset = jest.spyOn(svc.scoringService, 'resetScore');
    svc.setCheckedShuffle(false);
    expect(svc.isShuffleEnabled()).toBe(false);
    expect(localStorage.getItem('checkedShuffle')).toBe('false');
    expect(reset).toHaveBeenCalled();
  });

  it('emits the new value on checkedShuffle$', () => {
    const { svc } = boot();
    const seen: boolean[] = [];
    TestBed.runInInjectionContext(() => svc.checkedShuffle$.subscribe((v) => seen.push(v)));
    svc.setCheckedShuffle(true);
    TestBed.tick();
    expect(seen[seen.length - 1]).toBe(true);
  });

  it('CORRECTED in Phase 7a (was a pinned quirk): there is ONE flag — the data loader follows the toggle', () => {
    const { svc, loader } = boot(); // booted OFF
    svc.setCheckedShuffle(true);
    expect(svc.isShuffleEnabled()).toBe(true);
    expect(loader.shouldShuffle()).toBe(true);
    svc.setCheckedShuffle(false);
    expect(loader.shouldShuffle()).toBe(false);
  });
});

describe('shuffle state — display order and the questions accessor', () => {
  it('getQuestionsInDisplayOrder is the canonical list when shuffle is off, even if an order is held', () => {
    const { svc } = boot();
    svc.questions = [...CANONICAL];
    svc.shuffledQuestions = [...SHUFFLED];
    expect(texts(svc.getQuestionsInDisplayOrder())).toEqual(['Q1', 'Q2', 'Q3']);
  });

  it('getQuestionsInDisplayOrder is the shuffled list when shuffle is on and an order is held', () => {
    const { svc } = boot({ checkedShuffle: 'true' });
    svc.questions = [...CANONICAL];
    svc.shuffledQuestions = [...SHUFFLED];
    expect(texts(svc.getQuestionsInDisplayOrder())).toEqual(['Q3', 'Q1', 'Q2']);
    expect(texts(svc.questions)).toEqual(['Q3', 'Q1', 'Q2']); // the getter follows the same rule
    expect(svc.getDisplayedQuestion(0)?.questionText).toBe('Q3');
  });

  it('shuffle on but no order held yet: falls back to the canonical list', () => {
    const { svc } = boot({ checkedShuffle: 'true' });
    svc.questions = [...CANONICAL];
    expect(texts(svc.getQuestionsInDisplayOrder())).toEqual(['Q1', 'Q2', 'Q3']);
  });

  it('assigning the shuffled array back through `questions` never overwrites the canonical list', () => {
    const { svc } = boot({ checkedShuffle: 'true' });
    svc.questions = [...CANONICAL];
    svc.shuffledQuestions = [...SHUFFLED];

    svc.questions = svc.shuffledQuestions; // the identity the guard looks for

    // Look at the canonical list itself by switching the rule off.
    jest.spyOn(svc, 'isShuffleEnabled').mockReturnValue(false);
    expect(texts(svc.questions)).toEqual(['Q1', 'Q2', 'Q3']);
  });
});

describe('shuffle state — quiz switch and reset', () => {
  it('moving to a DIFFERENT quiz id drops the held shuffled order (QUIRK, pinned not endorsed: questionsSig is re-emitted with the OLD shuffled order before it is cleared)', () => {
    const { svc } = boot({ checkedShuffle: 'true' });
    svc.setActiveQuiz(quiz('quiz-a'));
    svc.shuffledQuestions = [...SHUFFLED];

    svc.setQuizId('quiz-b');

    expect(svc.quizId).toBe('quiz-b');
    expect(svc.shuffledQuestions).toEqual([]);
    expect(texts(svc.questionsSig())).toEqual(['Q3', 'Q1', 'Q2']);
  });

  it('setting the SAME quiz id keeps the held order', () => {
    const { svc } = boot({ checkedShuffle: 'true' });
    svc.setActiveQuiz(quiz('quiz-a'));
    svc.shuffledQuestions = [...SHUFFLED];

    svc.setQuizId('quiz-a');

    expect(texts(svc.shuffledQuestions)).toEqual(['Q3', 'Q1', 'Q2']);
  });

  it('resetAll (Restart / leave quiz) empties the held order and removes the persisted order, but keeps the flag', () => {
    const { svc } = boot({
      checkedShuffle: 'true',
      [SK_SHUFFLED_QUESTIONS]: JSON.stringify(SHUFFLED),
      [SK_SHUFFLED_QUESTIONS_QUIZ_ID]: 'quiz-a'
    });
    svc.setActiveQuiz(quiz('quiz-a'));

    svc.resetAll();

    expect(svc.shuffledQuestions).toEqual([]);
    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS)).toBeNull();
    expect(svc.isShuffleEnabled()).toBe(true);
    expect(localStorage.getItem('checkedShuffle')).toBe('true');
  });
});
