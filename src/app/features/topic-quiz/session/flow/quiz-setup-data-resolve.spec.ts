import { DestroyRef, createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';

import { QuizSetupDataService } from './quiz-setup-data.service';
import { QuizDataService } from '@features/topic-quiz/session/data/quizdata.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { QuizContentLoaderService } from './quiz-content-loader.service';
import { ExplanationTextService } from '@features/topic-quiz/session/services/explanation/explanation-text.service';
import { NextButtonStateService } from '@features/topic-quiz/session/state/next-button-state.service';
import { QuizQuestionDataService } from './quiz-question-data.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import { TimerService } from '@features/topic-quiz/session/services/timer/timer.service';

/**
 * The route-data subscription initializes the quiz ONCE per component instance: later emissions (a quiz switch, a Restart that re-resolves)
 * must not initialize again. The "already initialized" state lives in the subscription itself (per instance), never on a root-singleton service.
 */
describe('QuizSetupDataService.resolveQuizData initializes once per host', () => {
  let service: QuizSetupDataService;
  let loader: { initializeFetForQuizData: jest.Mock; initializeFetForShuffledQuiz: jest.Mock };
  let initialize: jest.SpyInstance;
  let navigate: jest.Mock;

  function makeHost(): { host: never; data$: Subject<unknown>; destroy: () => void } {
    const data$ = new Subject<unknown>();
    const env = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
    return {
      host: { activatedRoute: { data: data$ }, destroyRef: env.get(DestroyRef) } as never,
      data$,
      destroy: () => env.destroy()
    };
  }
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));

  beforeEach(() => {
    loader = { initializeFetForQuizData: jest.fn(), initializeFetForShuffledQuiz: jest.fn() };
    navigate = jest.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: ExplanationTextService, useValue: {} },
        { provide: NextButtonStateService, useValue: {} },
        { provide: QuizContentLoaderService, useValue: loader },
        { provide: QuizDataService, useValue: {} },
        { provide: QuizQuestionDataService, useValue: {} },
        { provide: QuizService, useValue: {} },
        { provide: QuizStateService, useValue: {} },
        { provide: Router, useValue: { navigate } },
        { provide: SelectedOptionService, useValue: {} },
        { provide: TimerService, useValue: {} }
      ]
    });
    service = TestBed.runInInjectionContext(() => new QuizSetupDataService());
    initialize = jest.spyOn(service as never, 'initializeQuiz').mockResolvedValue(undefined as never);
  });

  it('runs the initialization on the first emission only, but the per-emission steps on every emission', async () => {
    const { host, data$ } = makeHost();
    service.resolveQuizData(host);

    data$.next({ quizData: { quizId: 'a' } });
    await flush();
    data$.next({ quizData: { quizId: 'b' } }); // a quiz switch re-resolves the route data
    await flush();
    data$.next({ quizData: { quizId: 'b' } });
    await flush();

    expect(initialize).toHaveBeenCalledTimes(1);
    expect(loader.initializeFetForQuizData).toHaveBeenCalledTimes(3);
    expect(loader.initializeFetForShuffledQuiz).toHaveBeenCalledTimes(3);
  });

  it('keeps the state per host: a second component instance initializes again', async () => {
    const first = makeHost();
    const second = makeHost();
    service.resolveQuizData(first.host);
    service.resolveQuizData(second.host);

    first.data$.next({ quizData: { quizId: 'a' } });
    second.data$.next({ quizData: { quizId: 'a' } });
    await flush();

    expect(initialize).toHaveBeenCalledTimes(2);
  });

  it('a destroyed host ignores later emissions, and data without a quiz sends the user to selection without initializing', async () => {
    const { host, data$, destroy } = makeHost();
    service.resolveQuizData(host);

    data$.next({});
    await flush();
    expect(navigate).toHaveBeenCalledWith(['/select']);
    expect(initialize).not.toHaveBeenCalled();

    destroy();
    data$.next({ quizData: { quizId: 'late' } });
    await flush();
    expect(initialize).not.toHaveBeenCalled();
  });
});
