import type { SelectedOption } from '@shared/models';

import { norm } from '@shared/utils/text-norm';

import type { OptionItemFacts } from './option-item-facts';

/**
 * The background colour of an option item, decided from its facts. Moved out of OptionItemComponent unchanged (same cascade, same order, same colours).
 */
export const CORRECT_COLOR = '#43e756';
export const INCORRECT_COLOR = '#ff0000';
export const DISABLED_COLOR = '#a0a0a0';

export function getOptionBackgroundColor(v: OptionItemFacts): string | null {
  // Interview Mode: no correctness background color during the interview
  // (neutral selection is conveyed by the 'interview-selected' class instead).
  if (v.feedbackPolicy.isDeferred()) {
    return null;
  }
  const auto = autoRevealColor(v);
  if (auto !== undefined) return auto;

  const fullyResolved = fullyResolvedRevisitColor(v);
  if (fullyResolved !== undefined) return fullyResolved;

  const partial = partialMultiSuppressColor(v);
  if (partial !== undefined) return partial;

  const timer = timerColor(v);
  if (timer !== undefined) return timer;

  const correctPerfect = correctPerfectColor(v);
  if (correctPerfect !== undefined) return correctPerfect;

  if (!v.shouldHighlightOption()) {
    return suppressedHighlightColor(v);
  }

  // GREEN when the verdict authorized this option correct — including one the
  // user never picked, which is the terminal reveal.
  // TRI-STATE, because the negative branch below paints RED. 130eb7a1 fixed
  // the two CSS-class branches and left this one on the two-state view, so
  // the flash simply moved from a class to the inline background: measured
  // live, the row swept to #ff0000 by ~1691ms and only reached green at
  // ~1908ms, with NO incorrect-option class ever applied — which is why
  // class-based assertions could not see it.
  const correctness = v.currentOptionCorrectness();
  if (correctness === true) return CORRECT_COLOR;

  // RED IS ONLY EVER THE USER'S OWN WRONG PICK.
  //
  // This used to fall straight through to INCORRECT_COLOR. Because
  // `isCurrentOptionCorrect()` returns a plain boolean and collapses "no
  // authorized verdict yet" into false, EVERY highlighted option that was not
  // yet known-correct painted red — untouched options included. Selecting one
  // correct answer then one wrong one turned the two remaining, never-clicked
  // options red.
  //
  // Painting nothing is the correct render for "not known": it neither
  // invents correctness nor discloses the standing of an option the user
  // never chose.
  const wasSelected =
    v.binding()?.isSelected === true ||
    v.state.wasSelected === true ||
    v.isSelectedForCurrentQuestion();

  // An explicit false, never a pending one. `wasSelected` is true the instant
  // the user clicks, so gating red on anything weaker paints their correct
  // pick red for the entire round trip.
  return wasSelected && correctness === false ? INCORRECT_COLOR : null;
}

// AUTO-REVEAL: persistent flag wins over all other guards.
// Must be checked FIRST — the revisit guard below would return null
// for unclicked correct options on unresolved multi-answer questions,
// suppressing the green highlight that auto-reveal set.
export function autoRevealColor(v: OptionItemFacts): string | undefined {
  if (
    v.binding()?._autoRevealedCorrect === true ||
    v.binding()?.option?._autoRevealedCorrect === true
  ) {
    return CORRECT_COLOR;
  }
  return undefined;
}

// Previous-revisit: on a fully-resolved correct question, correct
// options must be green and incorrect must be dark gray.
export function fullyResolvedRevisitColor(v: OptionItemFacts): string | undefined {
  try {
    const _qIdxFR = v.resolveQuestionIndex();
    const resFR = v.questionResolution.resolveQuestionState(_qIdxFR, {
      includeDot: false
    });
    if (resFR.fullyResolvedCorrect) {
      const isCanonCorrect =
        v.questionResolution.isOptionInRevealedCorrectSet(
          v.binding()?.option,
          resFR.revealedCorrectOptionTexts
        );
      return isCanonCorrect ? CORRECT_COLOR : DISABLED_COLOR;
    }
  } catch (err: unknown) {
    console.error(
      'getOptionBackgroundColor fullyResolved check failed:',
      err
    );
  }
  return undefined;
}

// Imperfect-revisit / partial-multi guard: suppress green for unpicked
// correct options on partial multi-answer states.
export function partialMultiSuppressColor(v: OptionItemFacts): null | undefined {
  try {
    if (!v.state.userHasClicked && !v.binding()?.isSelected) {
      // If this option is already LOCKED (disabled because every correct answer
      // is now selected — including the "completed a partial M-A on revisit"
      // case), the question is effectively complete: let it gray via the
      // disabled path rather than suppressing the color.
      if (v.isDisabled()) return undefined;

      const _qIdxRev = v.resolveQuestionIndex();

      const res = v.questionResolution.resolveQuestionState(_qIdxRev, {
        includeDot: false
      });
      if (!res.fullyResolvedCorrect && res.isMultiAnswer) {
        return null;
      }
    }
  } catch (err: unknown) {
    console.error('getOptionBackgroundColor revisit-guard failed:', err);
  }
  return undefined;
}

// Timer-expiry handler stamped this binding — use stamped classes for color
export function timerColor(v: OptionItemFacts): string | null | undefined {
  if (v.isTimerStamped()) {
    if (v.isStampedCorrect()) return CORRECT_COLOR;
    const wasSelected = v.binding()?.isSelected || v.state.wasSelected;
    return wasSelected && !v.isStampedCorrect() ? INCORRECT_COLOR : null;
  }
  if (v.isTimerExpiredForThisQuestion()) {
    if (v.shouldShowCorrectOnTimeout()) return CORRECT_COLOR;
    // Keep the user's wrong selection red on timer expiry — but only once the
    // expired reveal has actually ARRIVED. This reads the same collapsed
    // source as the background path: the expiry flag is local and instant
    // while the reveal is a round trip, so a two-state read painted the pick
    // red in the gap between them.
    const wasSelected =
      v.binding()?.isSelected ||
      !!v.binding()?.option?.highlight ||
      v.state.wasSelected ||
      v.isSelectedForCurrentQuestion();
    return wasSelected && v.currentOptionCorrectness() === false
      ? INCORRECT_COLOR
      : null;
  }
  return undefined;
}

export function correctPerfectColor(v: OptionItemFacts): string | undefined {
  if (v.isCurrentOptionCorrect()) {
    const _qIdxARBg =
      v.activeQuestionIndex();
    if (
      v.resolutionState.isQuestionResolved(_qIdxARBg) ||
      v.binding()?.cssClasses?.['correct-option'] === true
    ) {
      return CORRECT_COLOR;
    }
  }
  return undefined;
}

// Color when shouldHighlightOption() is false (suppressed-highlight path).
export function suppressedHighlightColor(v: OptionItemFacts): string | null {
  const saSuppress = singleAnswerNoCorrectSuppress(v);
  if (saSuppress !== undefined) return saSuppress;

  const saIncorrect = singleAnswerIncorrectRed(v);
  if (saIncorrect !== undefined) return saIncorrect;

  // Dark gray for disabled unselected options (e.g. remaining
  // incorrect after all correct answers selected in multi-answer).
  // Gate on isDisabled() (authoritative) instead of the raw
  // binding.disabled flag — the flag can linger as true from a
  // prior question's timer-expiry stamping while isDisabled()
  // correctly returns false, producing a gray-but-enabled option.
  if (v.isDisabled() && !v.binding()?.isSelected) return DISABLED_COLOR;

  const maGray = multiAnswerGray(v);
  if (maGray !== undefined) return maGray;

  return null;
}

// Single-answer suppression: while no correct option has been selected
// for this question, never gray any non-selected option. Upstream
// pipelines occasionally leak b.disabled=true onto previously-clicked
// and never-clicked single-answer bindings, which would otherwise
// paint them gray after the user picks a 2nd incorrect option. The
// user must remain free to keep trying with a clear visual state.
export function singleAnswerNoCorrectSuppress(v: OptionItemFacts): null | undefined {
  const _qIdxSA =
    v.activeQuestionIndex();
  if (v.type() === 'single' && !v.binding()?.isSelected) {
    // Suppress the grey while no pick has been AUTHORIZED correct.
    //
    // The pristine lookup this replaces did two jobs: confirming the question
    // was single-answer (its correct set had exactly one member), and testing
    // the user's selections against the answer key. `type()` already answers
    // the first — registry-backed via resolveEffectiveDisabledType — and the
    // verdict answers the second, about the user's own picks only.
    if (!v.hasAuthorizedCorrectSelection(_qIdxSA)) return null;
  }
  return undefined;
}

// Single-answer: previously-clicked incorrect options should show
// red (not gray) once the correct answer has been found. Check
// binding flags first, then fall back to _selectionHistory
// (accumulative — unlike selectedOptionsMapSig which only keeps
// the latest pick for single-answer questions).
export function singleAnswerIncorrectRed(v: OptionItemFacts): string | undefined {
  if (
    v.type() === 'single' &&
    !v.binding()?.isSelected &&
    !v.isCurrentOptionCorrect()
  ) {
    const b = v.binding();
    const wasClickedByFlags =
      b?.option?.showIcon || b?.option?.highlight || b?.highlightIncorrect;
    if (wasClickedByFlags) {
      return INCORRECT_COLOR;
    }
    // Fallback: check accumulative selection history
    const _qIdxHist =
      v.activeQuestionIndex();
    const selHistory =
      v.selectedOptionService._selectionHistory.get(_qIdxHist) ?? [];
    const optText = norm(b?.option?.text);
    if (
      optText &&
      selHistory.some((s: SelectedOption) => norm(s?.text) === optText)
    ) {
      return INCORRECT_COLOR;
    }
  }
  return undefined;
}

// Multi-answer data-driven gray: when the user has selected every
// pristine-correct option for this question, every unselected
// (incorrect) option goes gray. Mirrors the isDisabled() check so
// visuals stay in lockstep without depending on the resolved-state map
// or b.disabled flags being set in sync.
export function multiAnswerGray(v: OptionItemFacts): string | undefined {
  if (v.type() === 'multiple' && !v.binding()?.isSelected) {
    const _qIdx =
      v.activeQuestionIndex();
    if (v.resolutionState.isMultiAnswerComplete(_qIdx)) {
      // Read the signal directly so OnPush auto-tracks selection changes.
      const selectionsMapBg =
        v.selectedOptionService.selectedOptionsMapSig();
      const selectionsBg = selectionsMapBg.get(_qIdx) ?? [];
      const selectedTextsBg = new Set(
        selectionsBg
          .map((s: SelectedOption) => norm(s?.text))
          .filter((t: string) => !!t)
      );
      for (const t of v.selectedOptionService.uiSelectedTextsForQuestion(
        _qIdx
      )) {
        selectedTextsBg.add(t);
      }
      const myTextBg = norm(v.binding()?.option?.text);
      if (!selectedTextsBg.has(myTextBg)) {
        return DISABLED_COLOR;
      }
    }
    // Legacy flag fallback
    if (
      v.resolutionState.isQuestionResolved(_qIdx) &&
      !v.isCurrentOptionCorrect()
    ) {
      return DISABLED_COLOR;
    }
  }
  return undefined;
}
