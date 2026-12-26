import type { MatDialog } from '@angular/material/dialog';

import type { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import type { QuizProgressionService } from '@features/topic-quiz/session/flow/quiz-progression.service';
import { swallow } from '@shared/utils/error-logging';
import {
  ConfirmDialogComponent,
  type ConfirmDialogData
} from '@features/topic-quiz/session/components/dialogs/confirm-dialog/confirm-dialog.component';

export type QuestionDirection = 'next' | 'previous';

/**
 * What the question commands use. Everything the page owns is handed in as a function, so the commands never see the component and the
 * order of effects below is the only thing they own.
 */
export interface QuestionCommandsDeps {
  readonly quizService: Pick<QuizService, 'quizId' | 'questions' | 'startNewAttempt'>;
  readonly progression: Pick<QuizProgressionService, 'unlockThrough' | 'clear'>;
  readonly dialog: Pick<MatDialog, 'open'>;
  /** May the user NOT move past the current question (the shared progression gate)? */
  readonly blocksProgression: () => boolean;
  readonly currentQuestionIndex: () => number;
  /** The component's own quiz id (the service's id is the fallback). */
  readonly quizId: () => string;
  readonly totalQuestions: () => number;
  /** Move one question in a direction (the setup service's navigation, with the page as its host). */
  readonly advanceQuestion: (direction: QuestionDirection) => Promise<void>;
  /** Reset the quiz for a new attempt (the setup service's restart, with the page as its host). */
  readonly resetQuiz: () => void;
}

export interface QuestionCommands {
  readonly next: () => Promise<void>;
  readonly previous: () => Promise<void>;
  /** Record that the attempt has reached a question (1-based), so QuizGuard accepts its route. Defaults to the one after the current. */
  readonly unlock: (throughOneBased?: number) => void;
  readonly scrollToTop: () => void;
  readonly restart: () => void;
}

/**
 * The question commands: Next, Previous, the progression unlock a forward move records, the scroll to the top that follows a move, and
 * Restart. It owns no state; what it pins down is the ORDER of effects (unlock, then move, then scroll; new attempt, then relock, then
 * reset).
 */
export function createQuestionCommands(d: QuestionCommandsDeps): QuestionCommands {
  /**
   * Record that the attempt has reached a question, so QuizGuard accepts its route. Next and keyboard advancement record the one
   * immediately after the current question (the default); a forward dot-jump records exactly the question it names. The single writer of
   * the marker for the page. The route is 1-based and the current index 0-based, so by default the question UNLOCKED is the one right after
   * the current route position.
   */
  const unlock = (throughOneBased: number = d.currentQuestionIndex() + 2): void => {
    const quizId = d.quizId() || d.quizService.quizId || undefined;
    if (!quizId) return;
    const total = Math.max(d.totalQuestions(), d.quizService.questions?.length ?? 0, 1);
    d.progression.unlockThrough(quizId, throughOneBased, total);
  };

  // On question navigation, bring the new question to the top of the page (the user may have scrolled down to the last option).
  const scrollToTop = (): void => {
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      swallow('question-commands#scrollToTop', err);
    }
  };

  const next = async (): Promise<void> => {
    // Independently enforced: never relies solely on the button's disabled attribute, since the keyboard path (ArrowRight/Enter) calls
    // this directly. A call that gets past this guard means the shared progression gate just agreed to let the user leave.
    if (d.blocksProgression()) return;
    unlock();
    await d.advanceQuestion('next');
    scrollToTop();
  };

  const previous = async (): Promise<void> => {
    await d.advanceQuestion('previous');
    scrollToTop();
  };

  const restart = (): void => {
    // Guard against accidental clicks mid-quiz: restart wipes every answer and reschedules the timer. A themed confirm dialog matches the
    // app (incl. dark mode) instead of the native confirm() box.
    const ref = d.dialog.open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
      width: '360px',
      panelClass: 'themed-confirm-dialog',
      // Narrator: the CDK focuses the dialog heading (tabindex -1) instead of the container; see ConfirmDialogComponent. Closing (Cancel,
      // Escape or Restart) returns focus to the Restart Quiz button that opened it.
      autoFocus: 'first-heading',
      restoreFocus: true,
      // The dialog is named by the inner heading (the outer title box is only layout).
      ariaLabelledBy: 'confirm-dialog-title',
      data: {
        title: 'Restart the quiz?',
        message: 'Your progress will be lost.',
        confirmText: 'Restart',
        cancelText: 'Cancel',
        confirmColor: 'warn'
      }
    });

    ref.afterClosed().subscribe((confirmed) => {
      if (!confirmed) return;
      // Restart = a NEW attempt, so the retake records its own High Scores row. Only the active attempt resets; the persistent
      // highScoresLocal history is intentionally left untouched.
      d.quizService.startNewAttempt();
      // A restarted attempt must relock every question past 1. The new attempt id already invalidates the OLD marker on read, but
      // clearing it too avoids leaving a stale, unreadable record behind.
      d.progression.clear();
      d.resetQuiz();
    });
  };

  return { next, previous, unlock, scrollToTop, restart };
}
