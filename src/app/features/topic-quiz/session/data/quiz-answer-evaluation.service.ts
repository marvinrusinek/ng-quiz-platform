import { inject, Service } from '@angular/core';

import { Option, QuizQuestion } from '@shared/models';

import { SK_USER_ANSWERS } from '@shared/constants/session-keys';
import { readLocalJson } from '@shared/utils/local-storage';

import { QuizOptionsService } from './quiz-options.service';

/**
 * What answer tracking needs from the session and cannot get from its own collaborators (QuizService supplies it, so this
 * service never imports QuizService).
 */
export interface AnswerTrackingContext {
  /** The question at a display index (QuizService.questions — shuffle-aware). */
  questionAt(index: number): QuizQuestion | null | undefined;
  /** The canonical question for a display index (shuffle-safe), or null. */
  canonicalAt(index: number): QuizQuestion | null;
  /** The question currently published to subscribers. */
  currentQuestion(): QuizQuestion | null;
  currentIndex(): number;
  isShuffleEnabled(): boolean;
  quizId(): string;
}

/**
 * Resolves a question's answer options and derives the shape of an answer
 * (how many correct options it has, whether it is multi-answer).
 *
 * The pristine SCORING verification this service used to carry is gone — see
 * the note where `verifyScoreAgainstPristine` stood. Nothing here decides
 * score any more.
 */
@Service()
export class QuizAnswerEvaluationService {
  // ── injects ─────────────────────────────────────────────────────
  private readonly optionsService = inject(QuizOptionsService);

  // ── answer tracking state (the ONE copy; moved out of QuizService) ──
  /** The option ids the user selected, per question index. Seeded from localStorage and persisted by recordUserAnswer. */
  userAnswers: any[] = readLocalJson<any[]>(SK_USER_ANSWERS, [], (err) =>
    console.error('QuizService.userAnswers localStorage parse failed:', err)
  );
  /** The resolved Option objects of the question last recorded / checked. */
  answers: Option[] = [];
  /** Whether the question last checked has more than one correct option. */
  multipleAnswer = false;

  // ── public methods ──────────────────────────────────────────────
  /**
   * Resolves user answer IDs to full Option objects from the question's options.
   * Returns the matched options array.
   */
  resolveAnswerOptions(
    answerIds: number[],
    question: QuizQuestion,
    questionIndex: number,
    shouldShuffle: boolean
  ): Option[] {
    if (!question || !Array.isArray(question.options)) {
      return answerIds.map((id) => ({ optionId: id }) as Option);
    }

    return answerIds
      .map((id) => {
        let match = question.options.find((o: Option) => o.optionId == id);

        if (!match) {
          const qPrefix = (questionIndex + 1).toString();
          const strId = id.toString();
          if (strId.length > qPrefix.length && strId.startsWith(qPrefix)) {
            const suffix = parseInt(strId.substring(qPrefix.length), 10);
            const optIdx = suffix - 1;
            if (question.options[optIdx]) match = question.options[optIdx];
          }
        }

        if (!match) {
          const answerId = id;
          match = question.options.find(
            (o: Option) =>
              (o.text && String(o.optionId) === String(answerId)) ||
              (o.text && String(o.value) === String(answerId))
          );
        }

        if (!match && !shouldShuffle) {
          if (typeof id === 'number' && id >= 0 && question.options[id]) {
            match = question.options[id];
          }
        }

        return match;
      })
      .filter((o): o is Option => !!o);
  }

  /**
   * Evaluates whether the user answered correctly for a given question.
   * Returns { isCorrect, numberOfCorrectAnswers, multipleAnswer, resolvedAnswers }.
   */
  async evaluateCorrectness(
    _qIndex: number,
    currentQuestion: QuizQuestion,
    userAnswerIds: number[]
  ): Promise<{
    isCorrect: boolean;
    numberOfCorrectAnswers: number;
    multipleAnswer: boolean;
    resolvedAnswers: Option[];
    answerIds: number[];
  }> {
    const numberOfCorrectAnswers = currentQuestion.options.filter(
      (option) => !!option.correct && String(option.correct) !== 'false'
    ).length;
    const multipleAnswer = numberOfCorrectAnswers > 1;

    const resolvedAnswers = userAnswerIds
      .map((id) => {
        const found = currentQuestion.options.find(
          (o: Option) => String(o.optionId) === String(id)
        );
        if (found) return found;

        if (typeof id === 'number') {
          if (id >= 0 && id < currentQuestion.options.length) {
            return currentQuestion.options[id];
          }
          if (id > 100) {
            const optIdx = (id % 100) - 1;
            if (optIdx >= 0 && optIdx < currentQuestion.options.length) {
              return currentQuestion.options[optIdx];
            }
          }
        }
        return { optionId: id } as Option;
      })
      .filter((o): o is Option => !!o);

    if (!resolvedAnswers || resolvedAnswers.length === 0) {
      return {
        isCorrect: false,
        numberOfCorrectAnswers,
        multipleAnswer,
        resolvedAnswers,
        answerIds: []
      };
    }

    const correctnessArray = await this.optionsService.determineCorrectAnswer(
      currentQuestion,
      resolvedAnswers
    );
    const allSelectedAreCorrect = correctnessArray.every((v) => v === true);
    const isCorrect =
      allSelectedAreCorrect &&
      correctnessArray.length === numberOfCorrectAnswers;
    const answerIds = resolvedAnswers
      .map((a) => a.optionId)
      .filter((id): id is number => id !== undefined);

    return {
      isCorrect,
      numberOfCorrectAnswers,
      multipleAnswer,
      resolvedAnswers,
      answerIds
    };
  }

  // `verifyScoreAgainstPristine()` is GONE.
  //
  // It cross-checked a caller-supplied `isCorrect` against the pristine bank
  // before allowing a score to land — an answer-key gate guarding an
  // answer-key claim. Its only caller was QuizService.scoreDirectly(), which
  // is also gone now that Topic Quiz credit comes solely from
  // QuizScoringService.creditResolvedQuestion on authorized verdict arrival.

  // ── answer tracking ─────────────────────────────────────────────
  /** Record the ids selected for a question, persist the whole array, and resolve them to the question's option objects. */
  recordUserAnswer(
    ctx: AnswerTrackingContext,
    questionIndex: number,
    answerIds: number[]
  ): void {
    this.userAnswers[questionIndex] = answerIds;
    try {
      localStorage.setItem(SK_USER_ANSWERS, JSON.stringify(this.userAnswers));
    } catch (err: unknown) {
      console.error(
        'QuizService.updateUserAnswer localStorage write failed:',
        err
      );
    }

    let question = ctx.questionAt(questionIndex);
    if (ctx.isShuffleEnabled() && ctx.quizId()) {
      const resolved = ctx.canonicalAt(questionIndex);
      if (resolved) question = resolved;
    }

    this.answers = this.resolveAnswerOptions(
      answerIds,
      question as QuizQuestion,
      questionIndex,
      ctx.isShuffleEnabled()
    );
  }

  /** Is the stored answer for this question (default: the current one) a correct one? Also refreshes `answers` and `multipleAnswer`. */
  async checkCorrectness(
    ctx: AnswerTrackingContext,
    index: number = -1
  ): Promise<boolean> {
    const qIndex = index >= 0 ? index : ctx.currentIndex();

    let currentQuestionValue: QuizQuestion | null = null;
    if (ctx.isShuffleEnabled()) {
      const resolved = ctx.canonicalAt(qIndex);
      if (resolved) currentQuestionValue = resolved;
    } else {
      currentQuestionValue = ctx.questionAt(qIndex) ?? ctx.currentQuestion();
    }

    if (!currentQuestionValue) return false;

    const storedAnswerIds = Array.isArray(this.userAnswers[qIndex])
      ? (this.userAnswers[qIndex] as number[])
      : [];

    const result = await this.evaluateCorrectness(
      qIndex,
      currentQuestionValue,
      storedAnswerIds
    );

    this.multipleAnswer = result.multipleAnswer;
    this.answers = result.resolvedAnswers;

    return result.isCorrect;
  }

  /** Add an option to the current selection and mirror the ids into userAnswers (in memory only — not persisted). */
  addAnswerForOption(
    ctx: AnswerTrackingContext,
    selectedOption: Option
  ): void {
    if (!this.answers) this.answers = [];

    const isOptionSelected = this.answers.some(
      (answer: Option) => answer.optionId === selectedOption.optionId
    );
    if (!isOptionSelected) this.answers.push(selectedOption);

    const answerIds = this.answers
      .map((answer: Option) => answer.optionId)
      .filter((id): id is number => id !== undefined);

    // Update the persistent userAnswers array for the current question
    const currentIndex = ctx.currentIndex();
    if (currentIndex >= 0) {
      if (!this.userAnswers) this.userAnswers = [];
      this.userAnswers[currentIndex] = answerIds;
    }
  }

}
