import { computed, type Signal } from '@angular/core';

import type { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QUESTION_ROUTE_REGEX } from '@shared/constants/route-patterns';
import type { Option, QuestionPayload, QuizQuestion } from '@shared/models';
import { withCorrectCountBanner } from '@shared/utils/correct-count-banner';
import { swallow } from '@shared/utils/error-logging';
import { norm } from '@shared/utils/text-norm';

/** The question the page renders: a payload as emitted, or one synthesized from the URL or the shuffled list. */
export type QuestionView =
  | QuestionPayload
  | { question: QuizQuestion; options: Option[]; explanation: string }
  | null;

/**
 * What the question view model reads. The quiz service's question list and shuffle state are read NON-reactively on purpose (plain getters),
 * which is why `questionsSig` is part of the contract: it is the one reactive signal that tells the view to recompute when the data arrives.
 */
export interface QuestionViewDeps {
  readonly quizService: Pick<QuizService, 'questionsSig' | 'questions' | 'shuffledQuestions' | 'isShuffleEnabled'>;
  /** The payload the page last received (may be stale or empty during initialization). */
  readonly payload: () => QuestionPayload | null;
  readonly currentQuestionIndex: () => number;
  /** The raw text signal written from many paths; only a fallback when the view has no question. */
  readonly fallbackText: () => string;
  /** The declared number of correct options for a question text, or null when the API has not said. */
  readonly correctCountOf: (questionText: string) => number | null;
  /** The banner wording ("Select N correct answers"), owned by the question manager. */
  readonly correctAnswersText: (count: number, optionCount?: number) => string;
}

export interface QuestionViewModel {
  readonly view: Signal<QuestionView>;
  readonly text: Signal<string>;
}

/**
 * The question view model: WHICH question the page renders and the text it shows, with the multi-answer banner. It owns no state.
 * Call once, after the signals it is given exist (a field initializer).
 */
export function createQuestionView(d: QuestionViewDeps): QuestionViewModel {
  const view = computed<QuestionView>(() => {
    const payload = d.payload();

    // REACTIVITY: track the questions signal so this recomputes when quiz data finishes loading. The URL override below reads the plain
    // `quizService.questions` GETTER (not a signal); without this the gate could compute once with no data, return empty options, and never
    // recompute when data arrives (the cold-load "options never show" bug).
    d.quizService.questionsSig();

    // URL-AUTHORITATIVE OVERRIDE: on /question/{quizId}/{N} the URL is the only source trusted. A payload whose question does not match the
    // URL question is a stale emission (typically Q1 leaking through the initialization chain) and must not render, so the payload is
    // synthesized from the URL-resolved question. `questions` already returns the display (shuffled) order when shuffle is active.
    try {
      const m = window.location.pathname.match(QUESTION_ROUTE_REGEX);
      if (m) {
        const urlIdx = Number(m[1]) - 1;
        const urlQ = d.quizService.questions?.[urlIdx];
        if (urlQ?.options?.length) {
          const urlText = norm(urlQ.questionText);
          const payloadText = norm(payload?.question?.questionText);
          if (!payloadText || urlText !== payloadText) {
            return { question: urlQ, options: urlQ.options, explanation: urlQ.explanation ?? '' };
          }
        }
      }
    } catch (err: unknown) {
      swallow('question-view.ts', err); /* non-browser env */
    }

    if (!payload?.question) return payload;

    const shuffled = d.quizService.shuffledQuestions;
    if (d.quizService.isShuffleEnabled() && shuffled?.length > 0) {
      const correctQ = shuffled[d.currentQuestionIndex() ?? 0];
      if (correctQ) {
        // ALWAYS use shuffled data when shuffle is active
        return { question: correctQ, options: correctQ.options ?? [], explanation: correctQ.explanation ?? '' };
      }
    }
    return payload;
  });

  /**
   * The displayed question text, derived from the URL-authoritative `view` rather than the raw text signal (which several paths still write
   * with Q1's text on a deep link, rendering Q1's text beside Q5's options). A declared multi-answer count appends the banner.
   *
   * THE COUNT IS DECLARED, NOT COUNTED: `correctCount` is cardinality (how many are right, never which), shipped by `/questions` and stored
   * by question text, so neither the options nor the answer key are consulted. FAILS CLOSED: null (not declared) or 1 or less renders no
   * banner. The wording comes from the question manager and the markup from `withCorrectCountBanner`, each the single source for its half.
   */
  const text = computed(() => {
    const current = view();
    const baseText = (current?.question?.questionText ?? d.fallbackText() ?? '').trim();
    if (!baseText) return '';
    const declaredCount = d.correctCountOf(baseText);
    if (declaredCount === null || declaredCount <= 1) return baseText;
    return withCorrectCountBanner(baseText, d.correctAnswersText(declaredCount, current?.options?.length));
  });

  return { view, text };
}
