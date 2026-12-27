import { inject, Injector, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import type { QuizQuestion } from '@shared/models';
import { swallow } from '@shared/utils/error-logging';
import { TopicQuizTypeRegistry } from '@features/topic-quiz/session/services/api/topic-quiz-type-registry.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';

/**
 * Post-fetch enrichment of a quiz's questions (moved out of QuizService; same
 * order, same fail-soft behavior). Owns no state.
 *
 * Both collaborators are resolved LAZILY through the injector, exactly as
 * before: constructing the type registry or the verdict service eagerly would
 * pull their HTTP stacks into the construction of QuizService.
 */
@Service()
export class QuestionHydrationService {
  private readonly injector = inject(Injector);

  /**
   * Fire-and-forget load of this quiz's DECLARED question types. The registry
   * answers `null` until the response lands, and every consumer keeps its
   * existing inference as a fallback, so a slow or failed load changes nothing.
   */
  loadDeclaredTypes(quizId: string): void {
    try {
      this.injector.get(TopicQuizTypeRegistry, null)?.load(quizId).subscribe();
    } catch (err: unknown) {
      swallow('question-hydration.service.ts type-registry load', err);
    }
  }

  /**
   * Start the declared-type load for `quizId` and return the step that finishes
   * the hydration once the questions are known.
   *
   * Deliberately not fatal: type is not correctness, so an unreachable API leaves
   * the quiz playable on the count-based fallback. `load` is cached per quiz, so
   * this rides on the request `loadDeclaredTypes` already started.
   */
  begin(quizId: string): {
    finish: (questions: QuizQuestion[]) => Promise<void>;
  } {
    let registry: TopicQuizTypeRegistry | null = null;
    let typesLoaded: Promise<unknown> = Promise.resolve();
    try {
      registry = this.injector.get(TopicQuizTypeRegistry, null);
      if (registry) {
        typesLoaded = firstValueFrom(registry.load(quizId)).catch(
          () => undefined
        );
      }
    } catch (err: unknown) {
      swallow('question-hydration.service.ts type-registry load', err);
    }

    return {
      finish: async (questions) => {
        // Awaited, unlike the fire-and-forget load: stamping after the questions
        // render would leave the first question mid-flight on the count-based
        // fallback, which is the race this exists to close.
        await typesLoaded;
        registry?.applyDeclaredTypes(questions);

        // RESTORE WHAT THIS SESSION ALREADY EARNED. The verdict store is in
        // memory, so a reload empties it; rehydration is validated against the
        // CURRENT question set, so it can only run once `/questions` answered.
        // A persisted entry for a question this quiz no longer serves is dropped,
        // and a live in-memory verdict always wins over a persisted one.
        try {
          this.injector
            .get(QuestionVerdictService, null)
            ?.rehydrateEarnedVerdicts(
              quizId,
              questions.map((q) => q?.questionText ?? '')
            );
        } catch (err: unknown) {
          swallow('question-hydration.service.ts earned-verdict rehydrate', err);
        }
      }
    };
  }
}
