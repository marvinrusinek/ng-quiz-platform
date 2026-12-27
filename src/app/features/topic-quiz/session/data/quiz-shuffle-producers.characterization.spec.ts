/**
 * CHARACTERIZATION of the TWO shuffle producers, written before Phase 7.
 *
 *   producer 1: QuizDataService.prepareQuizSession  (flag = QuizService.isShuffleEnabled())
 *               -> QuizShuffleService.prepareShuffle/buildShuffledQuestions -> QuizService.applySessionQuestions
 *   producer 2: QuizService.fetchQuizQuestions -> QuizDataLoaderService.fetchQuizQuestions
 *               (flag = the LOADER's own shuffleEnabledSig) -> buildAndPersistShuffled
 *
 * The order DECISION lives in QuizShuffleService.prepareShuffle, which is idempotent per quiz id ("shuffle exactly
 * once per quiz session"), so two producers calling it agree. What this spec pins is what happens AROUND that: which
 * producer ran, and what ends up in questionsSig / shuffledQuestions / the persisted keys.
 */
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom, of } from 'rxjs';

import { TopicQuizQuestionsService } from '@core/api/topic-quiz-questions.service';
import type { QuizQuestion } from '@shared/models';
import {
  SK_SHUFFLED_QUESTIONS,
  SK_SHUFFLED_QUESTIONS_QUIZ_ID
} from '@shared/constants/session-keys';
import { ArrayUtils } from '@shared/utils/array-utils';

import { QuizShuffleService } from '@features/topic-quiz/session/flow/quiz-shuffle.service';
import { QuizDataLoaderService } from './quiz-data-loader.service';
import { QuizDataService } from './quizdata.service';
import { QuizService } from './quiz.service';

const QUIZ = 'quiz-a';
const VIEWS = {
  quizId: QUIZ,
  questions: [1, 2, 3, 4, 5, 6].map((n) => ({
    questionText: `Q${n}`,
    type: 'single',
    difficulty: 'beginner',
    options: [{ text: `Q${n}-a` }, { text: `Q${n}-b` }, { text: `Q${n}-c` }]
  }))
};
const CANONICAL = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'];
const texts = (xs: readonly QuizQuestion[] | null | undefined) => (xs ?? []).map((x) => x.questionText);
const optionTexts = (xs: readonly QuizQuestion[]) => xs.map((x) => x.options.map((o) => o.text).join(','));

let call = 0;
function boot(seed: Record<string, string> = {}) {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('_shuffleCacheV2', '1');
  for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
  // Deterministic but NOT constant: every shuffle call rotates by one more, so two independent shuffles would differ.
  call = 0;
  jest.spyOn(ArrayUtils, 'shuffleArray').mockImplementation(<T>(xs: T[]): T[] => {
    call++;
    const k = (call % Math.max(xs.length, 1)) || 1;
    return [...xs.slice(k), ...xs.slice(0, k)];
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => null } }, params: of({}) } },
      { provide: TopicQuizQuestionsService, useValue: { loadQuestions: () => of(VIEWS.questions) } }
    ]
  });
  return {
    svc: TestBed.inject(QuizService),
    loader: TestBed.inject(QuizDataLoaderService),
    data: TestBed.inject(QuizDataService),
    shuffle: TestBed.inject(QuizShuffleService)
  };
}

afterEach(() => jest.restoreAllMocks());

function snapshot(svc: QuizService, loader: QuizDataLoaderService) {
  return {
    held: texts(svc.shuffledQuestions),
    sig: texts(svc.questionsSig()),
    display: texts(svc.getQuestionsInDisplayOrder()),
    persisted: texts(JSON.parse(localStorage.getItem(SK_SHUFFLED_QUESTIONS) ?? '[]')),
    persistedQuizId: localStorage.getItem(SK_SHUFFLED_QUESTIONS_QUIZ_ID)
  };
}

describe('shuffle producers — OFF everywhere (baseline)', () => {
  it('neither producer reorders anything', async () => {
    const { svc, loader, data } = boot();
    await firstValueFrom(data.prepareQuizSession(QUIZ));
    await svc.fetchQuizQuestions(QUIZ);
    const s = snapshot(svc, loader);
    expect(s.sig).toEqual(CANONICAL);
    expect(s.held).toEqual(CANONICAL);
    expect(s.display).toEqual(CANONICAL);
  });
});

describe('shuffle producers — persisted flag, first load (no stored order)', () => {
  it('prepareQuizSession shuffles via QuizShuffleService and publishes the order', async () => {
    const { svc, loader, data, shuffle } = boot({ checkedShuffle: 'true' });
    await firstValueFrom(data.prepareQuizSession(QUIZ));
    const s = snapshot(svc, loader);
    expect(s.held).not.toEqual(CANONICAL);
    expect([...s.held].sort()).toEqual(CANONICAL); // a permutation: nothing lost or duplicated
    expect(s.display).toEqual(s.held);
    expect(shuffle.hasShuffleState(QUIZ)).toBe(true);
  });

  it('a later fetchQuizQuestions (loader flag also on) re-derives the SAME order from the same shuffle state', async () => {
    const { svc, loader, data } = boot({ checkedShuffle: 'true' });
    await firstValueFrom(data.prepareQuizSession(QUIZ));
    const afterProducer1 = snapshot(svc, loader);

    const returned = await svc.fetchQuizQuestions(QUIZ);

    expect(texts(returned)).toEqual(afterProducer1.held); // identity of order preserved, no second random draw
    const s = snapshot(svc, loader);
    expect(s.sig).toEqual(afterProducer1.held);
    expect(s.persisted).toEqual(afterProducer1.held);
    expect(s.persistedQuizId).toBe(QUIZ);
  });

  it('option order inside each question is also unchanged by the second producer', async () => {
    const { svc, data } = boot({ checkedShuffle: 'true' });
    await firstValueFrom(data.prepareQuizSession(QUIZ));
    const before = optionTexts(svc.shuffledQuestions);
    const returned = await svc.fetchQuizQuestions(QUIZ);
    expect(optionTexts(returned)).toEqual(before);
  });
});

describe('shuffle producers — runtime toggle in the intro (no reload)', () => {
  it('CORRECTED in Phase 7a (was a pinned quirk): after a runtime toggle both producers see the SAME flag, so questionsSig, the held order and the display order all agree', async () => {
    const { svc, loader, data } = boot(); // booted OFF
    svc.setCheckedShuffle(true);
    expect(loader.shouldShuffle()).toBe(true);

    await firstValueFrom(data.prepareQuizSession(QUIZ));
    const afterProducer1 = snapshot(svc, loader);
    expect(afterProducer1.held).not.toEqual(CANONICAL);

    const returned = await svc.fetchQuizQuestions(QUIZ);

    expect(texts(returned)).toEqual(afterProducer1.held); // the loader re-derives the same order (prepareShuffle is idempotent)
    const s = snapshot(svc, loader);
    expect(s.sig).toEqual(afterProducer1.held);
    expect(s.display).toEqual(afterProducer1.held);
    expect(s.held).toEqual(afterProducer1.held);
  });

  it('turning shuffle OFF again removes the persisted order and the shuffle state', async () => {
    const { svc, data, shuffle } = boot({ checkedShuffle: 'true' });
    await firstValueFrom(data.prepareQuizSession(QUIZ));
    expect(shuffle.hasShuffleState(QUIZ)).toBe(true);

    svc.setCheckedShuffle(false);

    expect(shuffle.hasShuffleState(QUIZ)).toBe(false);
    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS)).toBeNull();
    expect(svc.shuffledQuestions).toEqual([]);
  });
});

describe('shuffle producers — reload with a stored order and stored shuffle state', () => {
  it('a reload restores the SAME order (state + order persisted) and producers do not redraw', async () => {
    // first "page": shuffle on, produce and persist
    const first = boot({ checkedShuffle: 'true' });
    await firstValueFrom(first.data.prepareQuizSession(QUIZ));
    const persistedOrder = snapshot(first.svc, first.loader).held;
    const keep = {
      checkedShuffle: 'true',
      [SK_SHUFFLED_QUESTIONS]: localStorage.getItem(SK_SHUFFLED_QUESTIONS)!,
      [SK_SHUFFLED_QUESTIONS_QUIZ_ID]: localStorage.getItem(SK_SHUFFLED_QUESTIONS_QUIZ_ID)!,
      [`shuffleState:${QUIZ}`]: localStorage.getItem(`shuffleState:${QUIZ}`)!
    };

    // second "page": a fresh app instance over the same storage
    const second = boot(keep);
    expect(texts(second.svc.shuffledQuestions)).toEqual(persistedOrder); // restored at construction

    await firstValueFrom(second.data.prepareQuizSession(QUIZ));
    await second.svc.fetchQuizQuestions(QUIZ);
    const s = snapshot(second.svc, second.loader);
    expect(s.held).toEqual(persistedOrder);
    expect(s.display).toEqual(persistedOrder);
    expect(s.persisted).toEqual(persistedOrder);
  });

  it('the restored shuffle STATE maps the saved order back to original positions (identity for saved answers)', async () => {
    const first = boot({ checkedShuffle: 'true' });
    await firstValueFrom(first.data.prepareQuizSession(QUIZ));
    const order = texts(first.svc.shuffledQuestions);
    const toOriginal = order.map((_, displayIdx) => first.shuffle.toOriginalIndex(QUIZ, displayIdx));
    const keep = {
      checkedShuffle: 'true',
      [SK_SHUFFLED_QUESTIONS]: localStorage.getItem(SK_SHUFFLED_QUESTIONS)!,
      [SK_SHUFFLED_QUESTIONS_QUIZ_ID]: QUIZ,
      [`shuffleState:${QUIZ}`]: localStorage.getItem(`shuffleState:${QUIZ}`)!
    };

    const second = boot(keep);
    await firstValueFrom(second.data.prepareQuizSession(QUIZ));

    order.forEach((text, displayIdx) => {
      expect(second.shuffle.toOriginalIndex(QUIZ, displayIdx)).toBe(toOriginal[displayIdx]);
      expect(CANONICAL[second.shuffle.toOriginalIndex(QUIZ, displayIdx)!]).toBe(text);
    });
  });
});

describe('shuffle producers — shuffle OFF (added before Phase 7b, which merges the loader\'s order copy into the single owner)', () => {
  it('same page: producer 2 publishes the canonical list and leaves the session\'s held list untouched', async () => {
    const { svc, loader, data } = boot();
    await firstValueFrom(data.prepareQuizSession(QUIZ));
    const heldAfter1 = svc.shuffledQuestions;
    const heldTexts = texts(heldAfter1);

    const returned = await svc.fetchQuizQuestions(QUIZ);

    expect(texts(returned)).toEqual(CANONICAL);
    expect(texts(svc.questionsSig())).toEqual(CANONICAL);
    expect(svc.shuffledQuestions).toBe(heldAfter1); // same array instance: not replaced, not cleared
    expect(texts(svc.shuffledQuestions)).toEqual(heldTexts);
    expect(loader.shouldShuffle()).toBe(false);
  });

  it('refresh with a stored session list: it is restored at boot, and the FIRST loader fetch removes the persisted keys (legacy behavior, pinned)', async () => {
    const stored = JSON.stringify(
      CANONICAL.map((t) => ({ questionText: t, options: [{ optionId: 1, text: 'x' }, { optionId: 2, text: 'y' }] }))
    );
    const { svc } = boot({ [SK_SHUFFLED_QUESTIONS]: stored, [SK_SHUFFLED_QUESTIONS_QUIZ_ID]: QUIZ });
    expect(texts(svc.shuffledQuestions)).toEqual(CANONICAL); // restored at construction
    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS)).not.toBeNull();

    await svc.fetchQuizQuestions(QUIZ);

    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS)).toBeNull();
    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS_QUIZ_ID)).toBeNull();
    expect(texts(svc.shuffledQuestions)).toEqual(CANONICAL); // the in-memory held list is NOT cleared by it
    expect(texts(svc.questionsSig())).toEqual(CANONICAL);
  });

  it('shuffle ON, same page: every loader fetch re-persists the (same) order after clearing the keys', async () => {
    const { svc, data } = boot({ checkedShuffle: 'true' });
    await firstValueFrom(data.prepareQuizSession(QUIZ));
    const order = texts(svc.shuffledQuestions);
    await svc.fetchQuizQuestions(QUIZ);
    await svc.fetchQuizQuestions(QUIZ);
    expect(texts(JSON.parse(localStorage.getItem(SK_SHUFFLED_QUESTIONS)!))).toEqual(order);
    expect(localStorage.getItem(SK_SHUFFLED_QUESTIONS_QUIZ_ID)).toBe(QUIZ);
  });
});
