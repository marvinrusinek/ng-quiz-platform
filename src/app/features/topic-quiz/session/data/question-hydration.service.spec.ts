import { TestBed } from '@angular/core/testing';
import { Subject, throwError } from 'rxjs';

import type { QuizQuestion } from '@shared/models';
import { TopicQuizTypeRegistry } from '@features/topic-quiz/session/services/api/topic-quiz-type-registry.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';

import { QuestionHydrationService } from './question-hydration.service';

const questions = [{ questionText: 'Q1' }, { questionText: 'Q2' }] as QuizQuestion[];

function setup(registry: unknown, verdicts: unknown) {
  TestBed.configureTestingModule({
    providers: [
      { provide: TopicQuizTypeRegistry, useValue: registry },
      { provide: QuestionVerdictService, useValue: verdicts }
    ]
  });
  return TestBed.inject(QuestionHydrationService);
}

describe('QuestionHydrationService', () => {
  it('applies the declared types only AFTER the type load answered, then rehydrates earned verdicts for the current questions', async () => {
    const load$ = new Subject<void>();
    const order: string[] = [];
    const registry = {
      load: jest.fn(() => load$),
      applyDeclaredTypes: jest.fn(() => order.push('apply'))
    };
    const verdicts = {
      rehydrateEarnedVerdicts: jest.fn(() => order.push('rehydrate'))
    };
    const hydration = setup(registry, verdicts).begin('quiz-a');

    const finished = hydration.finish(questions);
    expect(registry.applyDeclaredTypes).not.toHaveBeenCalled(); // still waiting for the API

    load$.next();
    load$.complete();
    await finished;

    expect(order).toEqual(['apply', 'rehydrate']);
    expect(registry.applyDeclaredTypes).toHaveBeenCalledWith(questions);
    expect(verdicts.rehydrateEarnedVerdicts).toHaveBeenCalledWith('quiz-a', ['Q1', 'Q2']);
  });

  it('is not fatal when the type load fails: the quiz stays playable on the fallback', async () => {
    const registry = {
      load: jest.fn(() => throwError(() => new Error('offline'))),
      applyDeclaredTypes: jest.fn()
    };
    const verdicts = { rehydrateEarnedVerdicts: jest.fn() };

    await expect(setup(registry, verdicts).begin('quiz-a').finish(questions)).resolves.toBeUndefined();
    expect(verdicts.rehydrateEarnedVerdicts).toHaveBeenCalled();
  });

  it('survives a missing registry and a throwing verdict service', async () => {
    const verdicts = {
      rehydrateEarnedVerdicts: jest.fn(() => {
        throw new Error('boom');
      })
    };
    const hydration = setup(null, verdicts);
    hydration.loadDeclaredTypes('quiz-a'); // no registry: no throw
    await expect(hydration.begin('quiz-a').finish(questions)).resolves.toBeUndefined();
  });

  it('loadDeclaredTypes starts the (cached) load for the quiz without waiting', () => {
    const subscribe = jest.fn();
    const registry = { load: jest.fn(() => ({ subscribe })) };
    setup(registry, null).loadDeclaredTypes('quiz-b');
    expect(registry.load).toHaveBeenCalledWith('quiz-b');
    expect(subscribe).toHaveBeenCalled();
  });
});
