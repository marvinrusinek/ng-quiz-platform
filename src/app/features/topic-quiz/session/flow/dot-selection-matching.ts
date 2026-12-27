import { Option, QuizQuestion, SelectedOption } from '@shared/models';

import { isOptionCorrect } from '@shared/utils/is-option-correct';
import { resolveIsMultiAnswer } from '@shared/utils/question-type-authority';
import { norm } from '@shared/utils/text-norm';

/**
 * Pure correct-option matching for the progress dots (moved out of QuizDotStatusService unchanged). Everything here takes its
 * inputs explicitly — the question, its fallback options, the selections — so it needs no service graph to be tested.
 */

export function selectionMatchesOption(
  selection: Partial<SelectedOption> | null | undefined,
  option: Partial<Option> | null | undefined,
  optionIndex?: number
): boolean {
  if (!selection || !option) return false;

  const normalize = (value: unknown): string => norm(value);
  const selectionId = String(selection.optionId ?? '').trim();
  const optionId = String(option.optionId ?? '').trim();

  if (selectionId !== '' && optionId !== '' && selectionId === optionId) {
    return true;
  }

  const selectionText = normalize(selection.text);
  const optionText = normalize(option.text);
  if (
    selectionText !== '' &&
    optionText !== '' &&
    selectionText === optionText
  ) {
    return true;
  }

  const selectionDisplayIndex = Number(
    (selection as any)?.displayIndex ?? (selection as any)?.index ?? -1
  );
  return (
    Number.isInteger(optionIndex) && selectionDisplayIndex === optionIndex
  );
}

export function getResolvedCorrectOptionEntries(
  question: QuizQuestion | null | undefined,
  fallbackOptions: Option[] = []
): Array<{ option: Option; index: number }> {
  const options =
    Array.isArray(question?.options) && question!.options.length > 0
      ? question!.options
      : fallbackOptions;

  if (!Array.isArray(options) || options.length === 0) return [];

  const correctIds = new Set<number>();
  const correctTexts = new Set<string>();

  if (Array.isArray((question as any)?.answer)) {
    for (const answer of (question as any).answer) {
      if (!answer) continue;

      const id = Number(answer.optionId);
      if (!Number.isNaN(id)) correctIds.add(id);

      const text = norm(answer.text);
      if (text) correctTexts.add(text);
    }
  }

  const resolvedFromAnswers = options
    .map((opt: Option, index: number) => ({ option: opt, index }))
    .filter(({ option }) => {
      const id = Number(option?.optionId);
      const text = norm(option?.text);

      return (
        (!Number.isNaN(id) && correctIds.has(id)) ||
        (!!text && correctTexts.has(text))
      );
    });

  if (resolvedFromAnswers.length > 0) return resolvedFromAnswers;

  return options
    .map((opt: Option, index: number) => ({ option: opt, index }))
    .filter(({ option }) => isOptionCorrect(option));
}

export function getResolvedCorrectOptions(
  question: QuizQuestion | null | undefined,
  fallbackOptions: Option[] = []
): Option[] {
  return getResolvedCorrectOptionEntries(question, fallbackOptions).map(
    ({ option }) => option
  );
}

export function matchesAnyCorrectOption(
  selection: Partial<SelectedOption> | null | undefined,
  question: QuizQuestion | null | undefined,
  fallbackOptions: Option[] = []
): boolean {
  return getResolvedCorrectOptionEntries(question, fallbackOptions).some(
    ({ option, index }) =>
      selectionMatchesOption(selection, option, index)
  );
}

/**
 * True when EVERY correct option of a multi-answer question is selected and nothing else is (the optimistic "fully correct"
 * gate). Needs more than one correct option; an empty selection, an incorrect pick or a partial set is false.
 */
export function hasOptimisticCorrectSelection(
  selections: SelectedOption[],
  question: QuizQuestion | null | undefined,
  fallbackOptions: Option[]
): boolean {
  if (selections.length === 0) return false;

  const correctOptionEntries = getResolvedCorrectOptionEntries(
    question,
    fallbackOptions
  );

  if (correctOptionEntries.length <= 1) return false;

  const hasIncorrectSelection = selections.some(
    (selection) =>
      !matchesAnyCorrectOption(selection, question, fallbackOptions)
  );

  if (hasIncorrectSelection) return false;

  const matchedCorrectSelections = selections.filter((selection) =>
    matchesAnyCorrectOption(selection, question, fallbackOptions)
  );

  return matchedCorrectSelections.length === correctOptionEntries.length;
}

/**
 * Correctness of a set of selections against a question: true / false, or null when it cannot be judged (no options, no correct
 * option, or nothing selected). `displayedQuestion` is the question as DISPLAYED (its declared type decides single vs multiple);
 * `question` is the one the correctness is resolved from.
 */
export function evaluateSelectionOutcome(input: {
  selections: SelectedOption[];
  question: QuizQuestion | null | undefined;
  fallbackOptions: Option[];
  displayedQuestion: QuizQuestion | null | undefined;
}): boolean | null {
  const { selections, question, fallbackOptions, displayedQuestion } = input;

  if (
    (!question ||
      !Array.isArray(question.options) ||
      question.options.length === 0) &&
    fallbackOptions.length === 0
  )
    return null;

  const correctOptionEntries = getResolvedCorrectOptionEntries(
    question,
    fallbackOptions
  );
  const correctOptions = correctOptionEntries.map(({ option }) => option);
  // DECLARED TYPE WINS. `correctOptions.length > 1` used to be an equal arm of the OR, so the local answer key could promote a
  // declared single-answer question to multiple and switch this evaluator to the all-correct-selected completeness rule.
  const isMultipleAnswerQuestion = resolveIsMultiAnswer(
    displayedQuestion ?? question,
    correctOptions.length > 1
  );

  if (correctOptions.length === 0 || selections.length === 0) return null;

  const matchedCorrectSelections = selections.filter((selection) =>
    correctOptionEntries.some(({ option, index: optionIndex }) =>
      selectionMatchesOption(selection, option, optionIndex)
    )
  );

  const incorrectSelections = selections.filter(
    (selection) =>
      !correctOptionEntries.some(({ option, index: optionIndex }) =>
        selectionMatchesOption(selection, option, optionIndex)
      )
  );

  if (
    matchedCorrectSelections.length === 0 &&
    incorrectSelections.length === 0
  ) {
    return null;
  }

  if (isMultipleAnswerQuestion) {
    if (incorrectSelections.length > 0) return false;

    return matchedCorrectSelections.length === correctOptionEntries.length;
  }

  if (incorrectSelections.length > 0) return false;

  return matchedCorrectSelections.length > 0 ? true : null;
}
