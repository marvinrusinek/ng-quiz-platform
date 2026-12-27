import { Option, QuizQuestion, SelectedOption } from '@shared/models';

import { norm } from '@shared/utils/text-norm';

/**
 * Pure selection retrieval for the progress dots (moved out of QuizDotStatusService unchanged): which selections count for a
 * question, from which source. The service gathers the sources; nothing here touches a service.
 */

/** The options a question falls back to when it has none of its own: the displayed ones, else the current question's, only for the CURRENT question. */
export function fallbackOptionsFor(
  index: number,
  currentQuestionIndex: number,
  optionsToDisplay: Option[],
  currentQuestion: QuizQuestion | null
): Option[] {
  return index === currentQuestionIndex
    ? Array.isArray(optionsToDisplay) && optionsToDisplay.length > 0
      ? optionsToDisplay
      : Array.isArray(currentQuestion?.options)
        ? (currentQuestion!.options as Option[])
        : []
    : [];
}

/** Everything resolveSelectionsForQuestion needs, already read by the caller. */
export interface SelectionSources {
  index: number;
  currentQuestionIndex: number;
  optionsToDisplay: Option[];
  currentQuestion: QuizQuestion | null;
  /** The question resolved for `index` (canonical array, then the passed array, then the active quiz). */
  question: QuizQuestion | undefined;
  /** SelectedOptionService.selectedOptionsMap.get(index) */
  serviceSelection: SelectedOption[] | undefined;
  /** QuizService.selectedOptionsMap.get(index) */
  quizSelection: SelectedOption[] | undefined;
  /** QuizService.userAnswers (stored answer ids per question) */
  userAnswers: unknown[] | undefined;
}

/** Source priority: displayed options (current question) > SelectedOptionService map > QuizService map > stored answer ids. */
export function resolveSelectionsForQuestion(
  src: SelectionSources
): SelectedOption[] {
  const {
    index,
    currentQuestionIndex,
    optionsToDisplay,
    currentQuestion,
    question,
    serviceSelection,
    quizSelection,
    userAnswers
  } = src;
  const currentQuestionOptions = fallbackOptionsFor(
    index,
    currentQuestionIndex,
    optionsToDisplay,
    currentQuestion
  );
  const referenceOptions =
    Array.isArray(question?.options) && question!.options.length > 0
      ? question!.options
      : currentQuestionOptions;

  const sets = buildOptionMatchSets(referenceOptions);

  // Source 1: the currently-displayed options for the active question
  if (index === currentQuestionIndex && currentQuestionOptions.length > 0) {
    const displayedSelections = collectDisplayedSelections(
      currentQuestionOptions,
      index
    );
    if (displayedSelections.length > 0) {
      return pickRelevantSelections(displayedSelections, index, sets);
    }
  }

  // Source 2: SelectedOptionService map
  if (Array.isArray(serviceSelection) && serviceSelection.length > 0) {
    return pickRelevantSelections(serviceSelection, index, sets);
  }

  // Source 3: QuizService map
  if (Array.isArray(quizSelection) && quizSelection.length > 0) {
    return pickRelevantSelections(quizSelection, index, sets);
  }

  // Source 4: reconstruct from stored userAnswers (revisited questions only)
  if (index !== currentQuestionIndex) {
    const reconstructed = reconstructStoredSelections(
      index,
      question,
      userAnswers
    );
    if (reconstructed.length > 0) {
      return reconstructed;
    }
  }

  return [];
}

export function isSelectionActive(selection: SelectedOption): boolean {
  if (!selection) return false;

  return (
    selection.selected !== false &&
    (selection as any)?.checked !== false &&
    (selection as any)?.isSelected !== false &&
    (selection as any)?.active !== false
  );
}

function buildOptionMatchSets(referenceOptions: Option[]): {
  optionIdSet: Set<string>;
  optionTextSet: Set<string>;
  optionIndexSet: Set<number>;
} {
  const optionIdSet = new Set(
    referenceOptions.map((opt: Option, optIndex: number) => {
      const rawId = opt?.optionId;
      if (
        rawId !== undefined &&
        rawId !== null &&
        String(rawId).trim() !== ''
      ) {
        return String(rawId).trim();
      }
      return String(optIndex);
    })
  );
  const optionTextSet = new Set(
    referenceOptions.map((opt: Option) => norm(opt?.text)).filter(Boolean)
  );
  const optionIndexSet = new Set(
    referenceOptions.map((_opt: Option, optIndex: number) => optIndex)
  );
  return { optionIdSet, optionTextSet, optionIndexSet };
}

function pickRelevantSelections(
  selections: SelectedOption[],
  index: number,
  sets: {
    optionIdSet: Set<string>;
    optionTextSet: Set<string>;
    optionIndexSet: Set<number>;
  }
): SelectedOption[] {
  if (!Array.isArray(selections) || selections.length === 0) return [];

  const activeSelections = selections.filter((s) => isSelectionActive(s));
  if (activeSelections.length === 0) return [];

  const exactQuestionSelections = activeSelections.filter(
    (selection: SelectedOption) => selection?.questionIndex === index
  );
  if (exactQuestionSelections.length > 0) return exactQuestionSelections;

  const matchedSelections = activeSelections.filter(
    (selection: SelectedOption) => {
      const selectionId = String(selection?.optionId ?? '').trim();
      const selectionText = norm(selection?.text);
      const selectionDisplayIndex = Number(
        (selection as any)?.displayIndex ?? (selection as any)?.index ?? -1
      );

      return (
        (selectionId !== '' && sets.optionIdSet.has(selectionId)) ||
        (selectionText !== '' && sets.optionTextSet.has(selectionText)) ||
        sets.optionIndexSet.has(selectionDisplayIndex)
      );
    }
  );

  return matchedSelections.length > 0 ? matchedSelections : activeSelections;
}

function collectDisplayedSelections(
  currentQuestionOptions: Option[],
  index: number
): SelectedOption[] {
  return currentQuestionOptions
    .map((option: Option, optionIndex: number) => ({ option, optionIndex }))
    .filter(({ option }) => isSelectionActive(option as SelectedOption))
    .map(
      ({ option, optionIndex }) =>
        ({
          ...(option as SelectedOption),
          optionId: option?.optionId ?? optionIndex,
          questionIndex: index,
          displayIndex: Number(
            (option as any)?.displayIndex ??
              (option as any)?.index ??
              optionIndex
          ),
          selected: true
        }) as SelectedOption
    );
}

export function reconstructStoredSelections(
  index: number,
  question: QuizQuestion | undefined,
  userAnswers: unknown[] | undefined
): SelectedOption[] {
  const storedAnswerIds = Array.isArray(userAnswers?.[index])
    ? (userAnswers![index] as number[])
    : [];
  if (
    !(
      storedAnswerIds.length > 0 &&
      Array.isArray(question?.options) &&
      question!.options.length > 0
    )
  ) {
    return [];
  }
  return storedAnswerIds
    .map((answerId: number) => {
      const directMatch = question!.options.find(
        (opt: Option) => String(opt?.optionId ?? '') === String(answerId)
      );
      if (directMatch) {
        return {
          ...directMatch,
          optionId: directMatch.optionId ?? answerId,
          questionIndex: index,
          selected: true
        } as SelectedOption;
      }

      if (
        Number.isInteger(answerId) &&
        answerId >= 0 &&
        answerId < question!.options.length
      ) {
        return {
          ...question!.options[answerId],
          optionId: question!.options[answerId]?.optionId ?? answerId,
          questionIndex: index,
          displayIndex: answerId,
          selected: true
        } as SelectedOption;
      }

      return null;
    })
    .filter((selection): selection is SelectedOption => !!selection);
}
