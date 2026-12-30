import { Service, inject } from '@angular/core';
import { Subscription } from 'rxjs';
import { filter, take } from 'rxjs/operators';

import { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';


import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import type { AnswerProcessingHost } from './answer-processing-host';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { norm } from '@shared/utils/text-norm';

/**
 * Repaints a multi-answer question's bindings when its terminal verdict arrives after the click. It is the ONLY owner of the pending-wait map: one wait per question,
 * removed when the wait fires. Moved out of SocAnswerProcessingService unchanged.
 */
@Service()
export class TerminalRespreadService {
  private quizService = inject(QuizService);
  private verdicts = inject(QuestionVerdictService);

  /**
   * Questions with a terminal-repaint wait outstanding, keyed by quiz+question.
   *
   * Every click on an unfinished multi-answer question registers the intent to
   * repaint, but only one wait may exist per question — otherwise the completing
   * verdict is answered once per click. Entries are removed when the wait fires
   * (the stream is `take(1)`), so this never accumulates.
   */
  private readonly pendingRespreads = new Map<string, Subscription>();

  /**
   * Repaint every binding once the question is authorized-complete: correct
   * options enabled and active, the rest disabled.
   *
   * ── Why this waits for the verdict ─────────────────────────────────
   *
   * This used to run from the click, taking a correct-index set built at click
   * time. Under the API adapter the check is still in flight then — the phase is
   * `checking`, so nothing is authorized — which meant the indices came from the
   * local bank. The repaint was only ever synchronous BECAUSE the answer key was
   * in the browser, so it could not have survived the key's removal.
   *
   * It now runs when the terminal verdict lands, where `correctOptionTexts` is
   * the authorized reveal. Correct options are matched by TEXT, so shuffling or
   * any reordering of the display cannot misplace the repaint.
   */
  private respreadBindingsOnAllCorrect(
    comp: AnswerProcessingHost,
    correctTexts: ReadonlySet<string>
  ): void {
    queueMicrotask(() => {
      comp.optionBindings.set(
        (comp.optionBindings() ?? []).map((b: OptionBindings) => {
          const isCorrectOption = correctTexts.has(
            norm((b.option as any)?.text)
          );
          return {
            ...b,
            disabled: !isCorrectOption,
            isCorrect: isCorrectOption,
            option: b.option
              ? {
                  ...b.option,
                  active: isCorrectOption
                }
              : b.option
          };
        })
      );
      comp.cdRef.detectChanges();
    });
  }

  /**
   * Repaint now if the verdict is already terminal, otherwise when it arrives.
   *
   * Both branches are real. The API adapter leaves the check in flight across
   * the whole click, so the repaint is deferred; the local adapter resolves
   * during the same click, BEFORE this runs, so its arrival event has already
   * been and gone — subscribing alone would wait for something that will never
   * come again.
   */
  scheduleTerminalRespread(comp: AnswerProcessingHost): void {
    const quizId = (this.quizService as any)?.quizId as string | undefined;
    const questionText = comp?.currentQuestion?.()?.questionText as
      | string
      | undefined;
    if (!quizId || !questionText) return;

    const already = this.verdicts.verdictFor(quizId, questionText);
    if (this.shouldRespreadForVerdict(already)) {
      this.respreadFromVerdict(comp, questionText, already);
      return;
    }

    // ONE pending wait per question. Every click on an unfinished multi-answer
    // question passes through here, and without this the completing verdict
    // would be answered by one subscription per click.
    const key = `${quizId} ${norm(questionText)}`;
    if (this.pendingRespreads.has(key)) return;

    const sub = this.verdicts.terminalVerdicts$
      .pipe(
        filter(
          (e) =>
            e.quizId === quizId && norm(e.questionText) === norm(questionText)
        ),
        take(1)
      )
      .subscribe((e) => {
        this.pendingRespreads.delete(key);
        if (this.shouldRespreadForVerdict(e.state)) {
          this.respreadFromVerdict(comp, questionText, e.state);
        }
      });

    if (sub.closed) this.pendingRespreads.delete(key);
    else this.pendingRespreads.set(key, sub);
  }

  /**
   * The old gate, expressed in authorized terms.
   *
   * `computeAllCorrectInDurable` asked for PERFECT rather than the superset
   * rule — every correct option selected AND nothing wrong — because a wrong
   * pick must keep its red repaint instead of being greyed out with the losers.
   * That distinction is preserved here deliberately.
   */
  private shouldRespreadForVerdict(
    state: QuestionVerdictState | null
  ): boolean {
    if (!state || state.phase !== 'resolved') return false;
    if (state.isResolvedCorrect !== true) return false;

    for (const [, correct] of state.selectedVerdicts) {
      if (correct === false) return false;
    }
    return true;
  }

  /** Repaint, unless the component has moved on to another question. */
  private respreadFromVerdict(
    comp: AnswerProcessingHost,
    questionText: string,
    state: QuestionVerdictState
  ): void {
    // STALE GUARD, second layer. The verdict service already drops a response
    // that lost its generation race; this covers the other direction — a
    // response still current for ITS question arriving after the user has
    // navigated to a different one.
    const showing = comp?.currentQuestion?.()?.questionText as
      | string
      | undefined;
    if (!showing || norm(showing) !== norm(questionText)) return;

    this.respreadBindingsOnAllCorrect(
      comp,
      new Set(state.correctOptionTexts.map((t) => norm(t)))
    );
  }
}
