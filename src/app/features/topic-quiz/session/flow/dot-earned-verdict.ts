import { readPayload } from '@features/topic-quiz/session/services/verdict/earned-verdict-storage';
import { canonicalize } from '@features/topic-quiz/session/services/verdict/local-verdict.adapter';

import { DotResolved } from './dot-class';

/**
 * Read-only dot facts from the durable earned-verdict snapshot (moved out of QuizDotStatusService unchanged). The snapshot is
 * written when the server answers and survives a refresh or typed URL; nothing is guessed from the answer key. `questionText` is
 * the DISPLAYED question's text (the caller resolves it). Never throws.
 */

/**
 * The dot status the AUTHORIZED verdict gives a question (TODO #80): 'correct' / 'wrong' from a RESOLVED earned verdict, else
 * null. An EXPIRED question the player had already picked a (wrong) option on keeps that wrong dot (TODO #81); an expired one
 * with no pick is untouched. Pending, partial and unknown questions stay as they were.
 */
export function earnedDotStatus(quizId: string, questionText: string | undefined): DotResolved | null {
  try {
    if (!quizId || !questionText) return null;
    const canonical = canonicalize(questionText);
    const entry = readPayload(quizId).find((e) => canonicalize(e.questionText) === canonical);
    if (entry?.phase === 'expired') {
      return entry.selectedVerdicts.some(([, c]) => c === false) ? 'wrong' : null;
    }
    if (!entry || entry.phase !== 'resolved') return null;
    if (entry.isResolvedCorrect === true) return 'correct';
    if (entry.isResolvedCorrect === false) return 'wrong';
    return null;
  } catch {
    return null;
  }
}

/**
 * Did this question EXPIRE with no answer, according to the durable earned verdict (TODO #81)? The in-memory timer set is lost
 * on a refresh, which dropped the timed-out marker of an unanswered expired question.
 */
export function isEarnedExpiredUnanswered(quizId: string, questionText: string | undefined): boolean {
  try {
    if (!quizId || !questionText) return false;
    const canonical = canonicalize(questionText);
    return readPayload(quizId).some(
      (e) => e.phase === 'expired' && e.selectedVerdicts.length === 0 && canonicalize(e.questionText) === canonical
    );
  } catch {
    return false;
  }
}
