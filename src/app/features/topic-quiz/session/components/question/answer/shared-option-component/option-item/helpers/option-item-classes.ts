import type { Option } from '@shared/models';

import { questionTextForDisplayIndex } from '@features/topic-quiz/session/services/verdict/authorized-correctness';
import { norm } from '@shared/utils/text-norm';

import { isTimeoutRevealAuthorized } from './option-item-correctness';
import type { OptionItemFacts } from './option-item-facts';

/**
 * Which CSS classes an option item carries, decided from its facts. Moved out of OptionItemComponent unchanged (same cascade, same order, same class names): the
 * first scenario that applies wins (deferred feedback, auto-revealed, earlier wrong pick, expiry reveal, revisit / restored, live timer, then the default).
 */
export function getOptionClasses(v: OptionItemFacts): { [key: string]: boolean } {
  const classes = { ...v.binding().cssClasses };

  // Interview Mode: suppress all correctness classes AND any stale highlight/
  // selection classes carried over from a prior question, then show only a
  // NEUTRAL "selected" marker for THIS question's saved selection (authoritative
  // per current index — never the possibly-stale binding flag). No right/wrong
  // signal (colors, icons, correct/incorrect classes all off).
  if (v.feedbackPolicy.isDeferred()) {
    return {
      ...classes,
      'correct-option': false,
      'incorrect-option': false,
      'selected-option': false,
      highlighted: false,
      selected: false,
      'interview-selected': v.isSelectedForCurrentQuestion()
    };
  }

  // AUTO-REVEAL WINS, exactly as it does in getOptionBackgroundColor().
  //
  // Only the COLOR path honoured `_autoRevealedCorrect`; the class path fell
  // through to the verdict and stamped `incorrect-option` whenever the
  // verdict had not authorized this option — and `.incorrect-option` carries
  // `background-color: red !important`, which beats the inline green the
  // reveal had just set. The two paths have to agree or the more specific
  // one silently wins: on Directives Q8 that painted the user's own correct
  // picks red on top of their green.
  if (
    v.binding()?._autoRevealedCorrect === true ||
    v.binding()?.option?._autoRevealedCorrect === true
  ) {
    return { ...classes, 'correct-option': true, 'incorrect-option': false };
  }

  const earlierWrongClasses = getEarlierWrongPickClasses(v, classes);
  if (earlierWrongClasses) return earlierWrongClasses;

  // An EXPIRED question (the authoritative verdict says so) keeps its expiry reveal whenever it is shown: live, after a refresh, and on Next / Previous. This reads the
  // verdict itself, not the binding stamp, because the stamp is (rightly) not trusted on a revisit.
  const expiredClasses = getExpiredRevealClasses(v, classes);
  if (expiredClasses) return expiredClasses;

  const revisitClasses = getRevisitOptionClasses(v, classes);
  if (revisitClasses) return revisitClasses;

  if (v.isTimerStamped()) return classes;

  if (v.isTimerExpiredForThisQuestion()) {
    return getTimerExpiredOptionClasses(v, classes);
  }

  return getDefaultOptionClasses(v, classes);
}

export function getTimerExpiredOptionClasses(v: OptionItemFacts, classes: { [key: string]: boolean }): {
  [key: string]: boolean;
} {
  const wasSelected =
    v.binding()?.isSelected ||
    !!v.binding()?.option?.highlight ||
    v.state.wasSelected ||
    v.isSelectedForCurrentQuestion();

  const showCorrect = v.shouldShowCorrectOnTimeout();

  // RED ONLY ON AN AUTHORIZED FALSE.
  //
  // This negated a two-state boolean, so an option whose correctness nothing
  // had authorized yet counted as wrong.
  return {
    ...classes,
    'correct-option': showCorrect,
    'incorrect-option':
      wasSelected && v.currentOptionCorrectness() === false
  };
}

export function getDefaultOptionClasses(v: OptionItemFacts, classes: { [key: string]: boolean }): {
  [key: string]: boolean;
} {
  // Tri-state: undefined until something is authorized.
  const correctness = v.currentOptionCorrectness();
  const shouldHighlight = v.shouldHighlightOption();

  if (!shouldHighlight) {
    return clearHighlightClasses(v, classes);
  }

  // RED REQUIRES THE USER'S OWN PICK — same guard the timer-expiry branch
  // above already applies via `wasSelected`.
  //
  // `isCurrentOptionCorrect()` returns a plain boolean and collapses "not
  // authorized yet" to false, so `!isCorrect` was true for BOTH an authorized
  // wrong answer and an option nothing is known about. On a terminal verdict
  // that painted untouched options red alongside the one the user actually
  // clicked — and disclosed the correctness of options they never chose,
  // which unselected-disclosure.spec.ts forbids for disabled state.
  //
  // Green may still appear on an unselected option: that is the reveal.
  const wasSelected =
    v.binding()?.isSelected === true ||
    v.state.wasSelected === true ||
    v.isSelectedForCurrentQuestion();

  // NEITHER CLASS WHILE UNKNOWN.
  //
  // `!isCorrect` was true both for an authorized wrong answer and for an
  // option nothing had ruled on. The click renders while /check is still in
  // flight, so a CORRECT pick carried incorrect-option for the whole pending
  // window — and `.incorrect-option` wins on !important, which is the red
  // flash. Requiring an explicit false leaves the pending window neutral.
  return {
    ...classes,
    'correct-option': correctness === true,
    'incorrect-option': wasSelected && correctness === false
  };
}

export function clearHighlightClasses(v: OptionItemFacts, classes: { [key: string]: boolean }): {
  [key: string]: boolean;
} {
  return {
    ...classes,
    'correct-option': false,
    'incorrect-option': false,
    highlighted: false,
    selected: false,
    'selected-option': false
  };
}

/**
 * The expiry reveal, from the AUTHORIZED verdict (phase 'expired'): every authorized correct option is green, the player's own wrong picks are red, every other option stays
 * neutral (locked by the question's own lock). null when the verdict is not expired (or has not arrived: time running out alone authorizes nothing), so every other
 * state keeps its existing rules. Correctness for a picked option is its own verdict; for an unpicked one it is membership in the authorized correct set.
 */
export function getExpiredRevealClasses(v: OptionItemFacts, classes: {
  [key: string]: boolean;
}): { [key: string]: boolean } | null {
  try {
    const option = v.binding()?.option;
    if (!option?.text) return null;
    const qIdx = v.resolveQuestionIndex();
    if (!isTimeoutRevealAuthorized(v.quizService, qIdx, v.verdicts))
      return null;
    const quizId = (v.quizService as any)?.quizId as string | undefined;
    const questionText = questionTextForDisplayIndex(v.quizService, qIdx);
    if (!quizId || !questionText) return null;
    const own = v.verdicts.verdictForOption(quizId, questionText, option.text);
    const picked = own !== null;
    const correct = v.currentOptionCorrectness() === true;
    return {
      ...classes,
      selected: picked,
      'selected-option': picked,
      highlighted: picked,
      'correct-option': correct,
      'incorrect-option': own === false
    };
  } catch {
    return null;
  }
}

// A single-answer pick that was judged wrong and later REPLACED by another pick stays red, as it does on first visit. Driven by the
// verdict service's display history (not by the current selection), so it also holds after a revisit and after a later correct
// answer. Never for multi-answer questions.
export function getEarlierWrongPickClasses(v: OptionItemFacts, classes: {
  [key: string]: boolean;
}): { [key: string]: boolean } | null {
  try {
    const option = v.binding()?.option;
    if (!option?.text) return null;
    const { earlierPickVerdicts, isMultiAnswer } =
      v.questionResolution.resolveQuestionState(
        v.resolveQuestionIndex(),
        { includeWrongDetection: true }
      );
    if (
      !v.questionResolution.isEarlierWrongSinglePick(
        option,
        isMultiAnswer,
        earlierPickVerdicts
      )
    )
      return null;
    return {
      ...classes,
      selected: true,
      'selected-option': true,
      'correct-option': false,
      'incorrect-option': true,
      highlighted: true
    };
  } catch {
    return null;
  }
}

export function getRestoredFromVerdictClasses(v: OptionItemFacts, 
  classes: { [key: string]: boolean },
  judgment: 'correct' | 'incorrect' | 'unselected' | 'open',
  bindingDisabled = false
): { [key: string]: boolean } {
  if (judgment === 'open') {
    // A question that is still open (partial, or a wrong single-answer pick): an option not picked yet stays open until the question
    // itself locks it (its own `disabled` state), e.g. once the retry completes the question.
    return {
      ...classes,
      selected: false,
      'selected-option': false,
      'correct-option': false,
      'incorrect-option': false,
      highlighted: false,
      'disabled-option': bindingDisabled
    };
  }
  if (judgment === 'unselected') {
    return {
      ...classes,
      selected: false,
      'selected-option': false,
      'correct-option': false,
      'incorrect-option': false,
      highlighted: false,
      'disabled-option': true
    };
  }
  const correct = judgment === 'correct';
  return {
    ...classes,
    selected: true,
    'selected-option': true,
    'correct-option': correct,
    'incorrect-option': !correct,
    highlighted: true,
    'disabled-option': false
  };
}

export function getRevisitOptionClasses(v: OptionItemFacts, classes: {
  [key: string]: boolean;
}): { [key: string]: boolean } | null {
  // Defensive: a throw here must fall through to the timer/default class
  // logic (return null), never break the option render. Mirrors the
  // try/catch the original inline getOptionClasses() had around this block.
  try {
    // A RESOLVED question restored after a page refresh from its earned verdict, with a wrong pick among its picks: each pick is
    // painted from the server's judgment of THAT pick (green / red), every other option is locked out. Set only by that restore, and
    // never once the player clicks again.
    const restoredFromVerdict = (v.binding()?.option as any)
      ?._restoredFromVerdict as
      | 'correct'
      | 'incorrect'
      | 'unselected'
      | 'open'
      | undefined;
    if (restoredFromVerdict && !v.state.userHasClicked) {
      return getRestoredFromVerdictClasses(v, 
        classes,
        restoredFromVerdict,
        !!v.binding()?.disabled
      );
    }

    const questionIndex = v.resolveQuestionIndex();

    const {
      fullyResolvedCorrect,
      fullyResolvedWrong,
      revealedCorrectOptionTexts,
      selectedVerdicts
    } = v.questionResolution.resolveQuestionState(questionIndex, {
      includeWrongDetection: true
    });

    const option = v.binding()?.option;

    if (fullyResolvedCorrect) {
      return getFullyResolvedCorrectClasses(v, 
        classes,
        option,
        revealedCorrectOptionTexts,
        questionIndex
      );
    }

    // Engaged-but-partial question on revisit: repaint the first-visit colors
    // from the display-only snapshot (green selected-correct, red selected-
    // wrong, neutral untouched). Gated on !_userHasClicked so a fresh click
    // re-engages live interaction. This snapshot never feeds the auto-reveal,
    // so restoring it can't trigger the "all incorrects selected" reveal.
    if (
      !v.state.userHasClicked &&
      v.selectedOptionService.hasRevisitDisplay(questionIndex)
    ) {
      return getPartialRevisitClasses(v, 
        classes,
        option,
        selectedVerdicts,
        questionIndex
      );
    }

    // A LIVE expiry is a reveal, not a revisit: isTimerStamped() is true only while the question expires under the player's eyes (a revisit or arrival does not trust the
    // stamp), and the stamp has already given the correct option its correct-option class. Clearing it here removed that green from the option the player never clicked.
    if (
      fullyResolvedWrong &&
      !v.state.userHasClicked &&
      !v.isTimerStamped()
    ) {
      return clearRevisitClasses(v, classes);
    }

    return null;
  } catch (err: unknown) {
    console.error('getRevisitOptionClasses failed:', err);
    return null;
  }
}

export function getFullyResolvedCorrectClasses(v: OptionItemFacts, 
  classes: { [key: string]: boolean },

  option: Option | undefined,

  revealedCorrectOptionTexts: ReadonlySet<string>,

  questionIndex: number
): { [key: string]: boolean } {
  const isCanonCorrectHere =
    v.questionResolution.isOptionInRevealedCorrectSet(
      option,
      revealedCorrectOptionTexts
    );

  if (isCanonCorrectHere) {
    return {
      ...classes,
      selected: true,
      'selected-option': true,
      'correct-option': true,
      'incorrect-option': false,
      highlighted: true,
      'disabled-option': false
    };
  }

  const wasClickedIncorrect = wasClickedIncorrectOnRevisit(v, 
    option,
    questionIndex
  );

  return {
    ...classes,
    selected: false,
    'selected-option': false,
    'correct-option': false,
    'incorrect-option': wasClickedIncorrect,
    highlighted: false,
    'disabled-option': !wasClickedIncorrect
  };
}

export function getPartialRevisitClasses(v: OptionItemFacts, 
  classes: { [key: string]: boolean },

  option: Option | undefined,

  selectedVerdicts: ReadonlyMap<string, boolean>,

  questionIndex: number
): { [key: string]: boolean } {
  const wasSelected = v.selectedOptionService.wasTextSelectedOnLastVisit(
    questionIndex,
    option?.text ?? ''
  );

  if (!wasSelected) {
    // Untouched on the last visit → neutral, still clickable on revisit.

    return clearRevisitClasses(v, classes);
  }

  const verdict = v.questionResolution.selectedVerdictForOption(
    option,
    selectedVerdicts
  );

  if (verdict === undefined) return clearRevisitClasses(v, classes);

  return {
    ...classes,

    selected: true,

    'selected-option': true,

    'correct-option': verdict === true,

    'incorrect-option': verdict === false,
    highlighted: true,
    'disabled-option': false
  };
}

export function wasClickedIncorrectOnRevisit(v: OptionItemFacts, 
  option: Option | undefined,
  questionIndex: number
): boolean {
  if (
    v.state.wasSelected ||
    v.state.userHasClicked ||
    !!v.binding()?.option?.showIcon ||
    !!v.binding()?.option?.highlight
  ) {
    return true;
  }

  const optionText = norm(option?.text);
  if (!optionText) return false;

  return v.selectedOptionService.wasOptionSelectedForQuestion(
    questionIndex,
    optionText
  );
}

export function clearRevisitClasses(v: OptionItemFacts, classes: { [key: string]: boolean }): {
  [key: string]: boolean;
} {
  return { ...clearHighlightClasses(v, classes), 'disabled-option': false };
}
