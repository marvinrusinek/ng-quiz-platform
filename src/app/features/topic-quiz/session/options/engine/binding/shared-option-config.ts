import type { BindingServices } from './binding-services';

import {
  SharedOptionConfig
} from '@shared/models';
import { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';

import { SK_SEL_Q } from '@shared/constants/session-keys';



import { resolveIsMultiAnswer } from '@shared/utils/question-type-authority';
import { isOptionCorrect } from '@shared/utils/is-option-correct';
import { norm } from '@shared/utils/text-norm';
import type { SharedConfigHost } from './binding-host';

export type SharedConfigServices = Pick<BindingServices, 'answerEvaluation' | 'optionService' | 'quizService' | 'selectedOptionService'>;

/**
 * Building the shared config one option row renders with (multi-answer flag, highlight decision, saved-selection match). Moved out of SharedOptionBindingService unchanged; the services they use are passed in.
 */
export function buildSharedOptionConfig(svc: SharedConfigServices, 
  comp: SharedConfigHost,
  b: OptionBindings,
  i: number
): SharedOptionConfig {
  const qIndex = comp.resolveCurrentQuestionIndex();
  const isMulti = resolveBuildIsMulti(svc, comp, qIndex);

  const isActuallySelected = b.isSelected;

  const optionKey = svc.optionService.keyOf(b.option, i);
  // AUTHORIZED KEYS ONLY. The `|| isOptionCorrect(b.option)` that used to sit
  // here made the local answer key a fallback for timeout painting, which
  // meant the reveal appeared to work while actually being computed in the
  // browser. The keys are populated from the expired verdict's
  // correctOptionTexts, so an empty set means "the reveal has not arrived" —
  // and painting nothing is the correct render for that moment.
  const showCorrectOnTimeout =
    comp.timerExpiredForQuestion() &&
    comp.timeoutCorrectOptionKeys?.has(optionKey) === true;

  const shouldHighlight = resolveShouldHighlight(svc, 
    comp,
    b,
    i,
    qIndex,
    isMulti,
    isActuallySelected,
    showCorrectOnTimeout
  );

  return buildConfigObject(svc, 
    comp,
    b,
    i,
    qIndex,
    isActuallySelected,
    shouldHighlight
  );
}

// Determine multi-answer from AUTHORITATIVE question data, not just
// comp.isMultiMode which can be wrong on refresh if question data
// hasn't fully loaded into the component yet.
//
// S5b: DECLARED TYPE FIRST. `qIndex` is a DISPLAY index and `questions` is a
// getter that returns shuffledQuestions while shuffle is active, so this
// reads the question the user is actually looking at. `authQ?.options` never
// carries `.correct` from the API, so the counted fallback is dead in
// production; it stays as the conservative, locally-derived default for the
// undeclared case, same as `determineQuestionType`/`resolveCorrectIndices`.
// MODE INPUTS still promote — `comp.isMultiMode`/`multipleAnswer` are
// checked first, same as before.
export function resolveBuildIsMulti(svc: SharedConfigServices, comp: SharedConfigHost, qIndex: number): boolean {
  const authQ = svc.quizService.questions?.[qIndex];
  const authCorrectCount = (authQ?.options ?? []).filter((o: any) =>
    isOptionCorrect(o)
  ).length;
  return (
    comp.isMultiMode ||
    svc.answerEvaluation.multipleAnswer ||
    resolveIsMultiAnswer(authQ, authCorrectCount > 1)
  );
}

export function resolveShouldHighlight(svc: SharedConfigServices, 
  comp: SharedConfigHost,
  b: OptionBindings,
  i: number,
  qIndex: number,
  isMulti: boolean,
  isActuallySelected: boolean,
  showCorrectOnTimeout: boolean
): boolean {
  if (isMulti && comp.hasUserClicked()) {
    // Hard Guard: For multi-answer live interaction, the durable click set
    // is the only authority for which options should highlight.
    const qIdx = comp.getActiveQuestionIndex?.() ?? qIndex;
    const durableSet: Set<number> | undefined =
      comp._multiSelectByQuestion?.get(qIdx);
    const isInDurableSet = durableSet ? durableSet.has(i) : false;
    return isInDurableSet || showCorrectOnTimeout;
  }
  if (!comp.hasUserClicked()) {
    // REFRESH PATH (both single & multi): Binding state is unreliable
    // because multiple init paths (generateOptionBindings, initializeFromConfig,
    // setOptionBindingsIfChanged) overwrite each other. Query the persisted
    // sel_Q* data directly from the service as the single source of truth.
    const matchEntry = findSavedSelectionMatch(svc, qIndex, b, i);
    if (matchEntry) {
      // For multi-answer: only highlight options that were actually selected
      // (selected: true). For single-answer: also highlight previously-clicked
      // wrong options (selected: false but showIcon/highlight set).
      if (isMulti) {
        return !!(matchEntry as any).selected || showCorrectOnTimeout;
      }
      return (
        !!(matchEntry as any).selected ||
        !!(matchEntry as any).showIcon ||
        !!(matchEntry as any).highlight ||
        showCorrectOnTimeout
      );
    }
    return showCorrectOnTimeout;
  }
  // Single-answer live interaction
  return !!b.option.highlight || isActuallySelected || showCorrectOnTimeout;
}

// Read persisted sel_Q* sessionStorage FIRST (the cleanest source), falling
// back to getSelectedOptionsForQuestion only if empty, then text-match the
// binding (ID/index fallbacks only when the saved entry has no text).
export function findSavedSelectionMatch(svc: SharedConfigServices, 
  qIndex: number,
  b: OptionBindings,
  i: number
): any {
  let saved: any[] = [];
  try {
    const raw = sessionStorage.getItem(SK_SEL_Q + qIndex);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        saved = parsed;
      }
    }
  } catch {
    /* ignore */
  }
  if (saved.length === 0) {
    saved =
      svc.selectedOptionService.getSelectedOptionsForQuestion(qIndex) ?? [];
  }
  const bText = norm(b.option?.text);
  return saved.find((s: any) => {
    const sText = norm((s as any).text);
    // If saved entry has text, ONLY match by text
    if (sText) return bText && sText === bText;
    // Legacy fallback (no text on saved entry): displayIndex then optionId
    const sIdx =
      (s as any).displayIndex ?? (s as any).index ?? (s as any).idx;
    if (sIdx != null && Number(sIdx) === i) return true;
    const sId = (s as any).optionId;
    const bId = b.option?.optionId;
    const sIdReal = sId != null && sId !== -1 && String(sId) !== '-1';
    const bIdReal = bId != null && bId !== -1 && String(bId) !== '-1';
    return sIdReal && bIdReal && String(sId) === String(bId);
  });
}

export function buildConfigObject(svc: SharedConfigServices, 
  comp: SharedConfigHost,
  b: OptionBindings,
  i: number,
  qIndex: number,
  isActuallySelected: boolean,
  shouldHighlight: boolean
): SharedOptionConfig {
  const isOnCorrectQuestion = comp.lastProcessedQuestionIndex === qIndex;
  const currentSelections =
    svc.selectedOptionService.getSelectedOptionsForQuestion(qIndex) ?? [];

  const verifiedOption = {
    ...b.option,
    selected: isActuallySelected,
    highlight: shouldHighlight,
    showIcon: shouldHighlight
  };

  return {
    option: verifiedOption,
    idx: i,
    type: comp.resolveInteractionType(),
    isOptionSelected: isActuallySelected,
    // KNOWN correct only. This drives highlight treatment, where "not yet
    // authorized" and "wrong" both mean don't paint it as correct — so
    // narrowing tri-state to a boolean is safe HERE specifically, and is
    // written explicitly rather than left to truthiness.
    isAnswerCorrect: b.isCorrect === true,
    highlightCorrectAfterIncorrect: comp.highlightCorrectAfterIncorrect(),
    shouldResetBackground:
      (comp.shouldResetBackground() ||
        (!isOnCorrectQuestion && currentSelections.length === 0)) &&
      !shouldHighlight,
    feedback: b.feedback ?? '',
    showFeedbackForOption: comp.showFeedbackForOption,
    optionsToDisplay: comp.optionsToDisplay,
    selectedOption: comp.selectedOption(),
    currentQuestion: comp.currentQuestion(),
    showFeedback: comp.showFeedback(),
    correctMessage: comp.correctMessage(),
    showCorrectMessage: !!comp.correctMessage(),
    explanationText: '',
    showExplanation: false,
    selectedOptionIndex: comp.selectedOptionIndex(),
    highlight: shouldHighlight
  };
}
