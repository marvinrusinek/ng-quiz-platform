import type { Option, QuizQuestion, SelectedOption } from '@shared/models';
import { isOptionCorrect } from '@shared/utils/is-option-correct';
import { norm } from '@shared/utils/text-norm';

/**
 * Pure decisions behind `QuizService.setCurrentQuestionIndex` (moved out of it
 * unchanged, so they can be unit-tested without the service graph).
 */

/**
 * On a revisit of a RESOLVED question: should its recorded completion state be
 * wiped? Only when the user did NOT genuinely answer it correctly last time.
 * "Correctly" is every canonical correct option text present in the saved
 * selections; the durable scoring record is trusted as a fallback because the
 * selections can be transiently cleared on navigation (a question scored
 * correct keeps its flags even then).
 */
export function shouldWipeCompletionOnRevisit(input: {
  selections: readonly SelectedOption[];
  options: readonly Option[];
  scored: boolean;
}): boolean {
  const correctTexts = new Set(
    input.options
      .filter((o: Option) => isOptionCorrect(o))
      .map((o: Option) => norm(o?.text))
      .filter((t: string) => !!t)
  );
  const selectedTexts = new Set(
    input.selections.map((s) => norm(s?.text)).filter((t: string) => !!t)
  );
  const userAnsweredCorrectly =
    correctTexts.size > 0 &&
    [...correctTexts].every((t: string) => selectedTexts.has(t));
  return !userAnsweredCorrectly && !input.scored;
}

/**
 * Re-hydrate the full Option objects (they carry the `.correct` flag) for the
 * selections saved on a question, so a revisit does not decrement the score.
 * Matches by optionId, with a trimmed-text fallback for robustness.
 */
export function restoreAnswersFor(
  question: Pick<QuizQuestion, 'options'> | null | undefined,
  prevSelected: readonly SelectedOption[] | undefined
): Option[] {
  if (!prevSelected || prevSelected.length === 0) return [];
  if (!question || !question.options) return [];
  const selectedIds = new Set(prevSelected.map((s) => s.optionId));
  return question.options.filter(
    (o: Option) =>
      selectedIds.has(o.optionId) ||
      prevSelected.some((s) => (s.text || '').trim() === (o.text || '').trim())
  );
}
