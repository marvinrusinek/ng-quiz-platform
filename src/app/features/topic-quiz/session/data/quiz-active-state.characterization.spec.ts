/**
 * CHARACTERIZATION of the "which quiz is active" state and of the session
 * question application, written BEFORE they are consolidated (QuizService
 * Phases 7-8). Pins current behavior so the consolidation can prove it changed
 * nothing observable. Quirks are named as such.
 *
 * Copies of "the current quiz" today: QuizService.activeQuiz / .selectedQuiz
 * (+ selectedQuizSig), QuizDataLoaderService.currentQuizSig, and the snapshots
 * in QuizDataService.
 */
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';

import { QuizStatus, type Quiz, type QuizQuestion } from '@shared/models';
import {
  SK_SHUFFLED_QUESTIONS,
  SK_SHUFFLED_QUESTIONS_QUIZ_ID
} from '@shared/constants/session-keys';

import { QuizDataLoaderService } from './quiz-data-loader.service';
import { QuizService } from './quiz.service';

const q = (text: string): QuizQuestion =>
  ({
    questionText: text,
    options: [
      { optionId: 1, text: 'a' },
      { optionId: 2, text: 'b' }
    ]
  }) as QuizQuestion;
const QS = [q('Q1'), q('Q2'), q('Q3')];
const quiz = (id: string): Quiz => ({ quizId: id, questions: QS }) as unknown as Quiz;
const texts = (xs: readonly QuizQuestion[]) => xs.map((x) => x.questionText);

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
  return { svc: TestBed.inject(QuizService), loader: TestBed.inject(QuizDataLoaderService) };
}

describe('active quiz state — setters', () => {
  it('setActiveQuiz publishes the quiz everywhere: id, questions, count, loader signal, getActiveQuiz', () => {
    const { svc, loader } = boot();
    const a = quiz('quiz-a');

    svc.setActiveQuiz(a);

    expect(svc.quizId).toBe('quiz-a');
    expect(svc.getCurrentQuizId()).toBe('quiz-a');
    expect(svc.getActiveQuiz()).toBe(a);
    expect(svc.activeQuiz).toBe(a);
    expect(texts(svc.questionsSig())).toEqual(['Q1', 'Q2', 'Q3']);
    expect(svc.totalQuestions()).toBe(3);
    expect(loader.currentQuizSig()).toBe(a); // the loader's copy
  });

  it('setActiveQuiz with shuffle on and an order held publishes the HELD order instead of the quiz order', () => {
    const { svc } = boot({ checkedShuffle: 'true' });
    svc.shuffledQuestions = [QS[2], QS[0], QS[1]];

    svc.setActiveQuiz(quiz('quiz-a'));

    expect(texts(svc.questionsSig())).toEqual(['Q3', 'Q1', 'Q2']);
  });

  it('setCurrentQuiz without a questions array only records the quiz and id', () => {
    const { svc, loader } = boot();
    const bare = { quizId: 'quiz-b' } as unknown as Quiz;

    svc.setCurrentQuiz(bare);

    expect(svc.activeQuiz).toBe(bare);
    expect(svc.quizId).toBe('quiz-b');
    expect(loader.currentQuizSig()).toBe(bare);
    expect(svc.questionsSig()).toEqual([]);
    expect(svc.totalQuestions()).toBe(0);
  });

  it('setCurrentQuiz with questions also publishes them and the count', () => {
    const { svc } = boot();
    svc.setCurrentQuiz(quiz('quiz-b'));
    expect(texts(svc.questionsSig())).toEqual(['Q1', 'Q2', 'Q3']);
    expect(svc.totalQuestions()).toBe(3);
  });

  it('setSelectedQuiz mirrors into the field and the signal (and not into the active quiz)', () => {
    const { svc } = boot();
    const sel = quiz('quiz-c');

    svc.setSelectedQuiz(sel);

    expect(svc.selectedQuiz).toBe(sel);
    expect(svc.selectedQuizSig()).toBe(sel);
    expect(svc.activeQuiz).toBeNull();
  });

  it('getTotalQuestionsCount follows the loader copy of the current quiz', async () => {
    const { svc } = boot();
    svc.setActiveQuiz(quiz('quiz-a'));
    const seen: number[] = [];
    TestBed.runInInjectionContext(() => svc.getTotalQuestionsCount('quiz-a').subscribe((n) => seen.push(n)));
    TestBed.tick();
    expect(seen[seen.length - 1]).toBe(3);
  });
});

describe('active quiz state — status flags', () => {
  it('setQuizStatus ignores CONTINUE once the quiz is completed, accepts everything else', () => {
    const { svc } = boot();
    svc.setQuizStatus(QuizStatus.STARTED);
    expect(svc.status).toBe(QuizStatus.STARTED);

    svc.quizCompleted = true;
    svc.setQuizStatus(QuizStatus.CONTINUE);
    expect(svc.status).toBe(QuizStatus.STARTED); // unchanged

    svc.setQuizStatus(QuizStatus.COMPLETED);
    expect(svc.status).toBe(QuizStatus.COMPLETED);
  });

  it('returnQuizSelectionParams reports the five selection fields', () => {
    const { svc } = boot();
    svc.startedQuizId = 's';
    svc.continueQuizId = 'c';
    svc.setCompletedQuizId('d');
    svc.quizCompleted = true;
    svc.setQuizStatus(QuizStatus.COMPLETED);

    expect(svc.returnQuizSelectionParams()).toEqual({
      startedQuizId: 's',
      continueQuizId: 'c',
      completedQuizId: 'd',
      quizCompleted: true,
      status: QuizStatus.COMPLETED
    });
  });

  it('quizId is read from localStorage `quizId` at construction (the intro writes that key, not the service)', () => {
    const { svc } = boot({ quizId: 'from-storage' });
    expect(svc.quizId).toBe('from-storage');
    svc.setQuizId('other');
    expect(localStorage.getItem('quizId')).toBe('from-storage'); // setQuizId does NOT persist it
  });
});

describe('applySessionQuestions — the real source of the held question order', () => {
  it('stores the session questions in the order given, persists them, sets id/count/signals, and fires quizReset$ once', () => {
    const { svc } = boot();
    let resets = 0;
    svc.quizReset$.subscribe(() => resets++);

    svc.applySessionQuestions('quiz-a', [QS[2], QS[0], QS[1]]);

    expect(svc.quizId).toBe('quiz-a');
    expect(texts(svc.shuffledQuestions)).toEqual(['Q3', 'Q1', 'Q2']);
    expect(texts(svc.questionsSig())).toEqual(['Q3', 'Q1', 'Q2']);
    expect(svc.totalQuestions()).toBe(3);
    expect(JSON.parse(localStorage.getItem(SK_SHUFFLED_QUESTIONS)!)).toHaveLength(3);
    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS_QUIZ_ID)).toBe('quiz-a');
    expect(resets).toBe(1);
  });

  it('a second apply for the same quiz is a no-op (guard) and does not reset again', () => {
    const { svc } = boot();
    let resets = 0;
    svc.quizReset$.subscribe(() => resets++);
    svc.applySessionQuestions('quiz-a', [QS[0], QS[1]]);

    svc.applySessionQuestions('quiz-a', [QS[2]]);

    expect(texts(svc.shuffledQuestions)).toEqual(['Q1', 'Q2']);
    expect(resets).toBe(1);
  });

  it('an empty question list still announces the reset and the id, but stores nothing', () => {
    const { svc } = boot();
    let resets = 0;
    svc.quizReset$.subscribe(() => resets++);

    svc.applySessionQuestions('quiz-a', []);

    expect(svc.quizId).toBe('quiz-a');
    expect(svc.shuffledQuestions).toEqual([]);
    expect(resets).toBe(1);
  });

  it('QUIRK (pinned, not endorsed): with shuffle OFF the canonical list stays empty after apply — the held/persisted order and questionsSig carry the questions instead', () => {
    const { svc } = boot();
    svc.applySessionQuestions('quiz-a', [QS[2], QS[0], QS[1]]);
    expect(svc.isShuffleEnabled()).toBe(false);
    expect(texts(svc.getQuestionsInDisplayOrder())).toEqual([]);
    expect(texts(svc.shuffledQuestions)).toEqual(['Q3', 'Q1', 'Q2']);
    expect(texts(svc.questionsSig())).toEqual(['Q3', 'Q1', 'Q2']);
  });
});
