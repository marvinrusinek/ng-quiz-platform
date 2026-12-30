
import { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';


import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import {
  allCorrectSelectedFromVerdict,
  selectedVerdictFor
} from '@features/topic-quiz/session/services/verdict/authorized-correctness';
import type { AnswerProcessingHost } from './answer-processing-host';
import { norm } from '@shared/utils/text-norm';

/**
 * The pure parts of multi-answer click processing: the authorized facts, the binding updates built from them, the disabled-set accessor and the feedback restore.
 * They read no service, so they are plain functions. Moved out of SocAnswerProcessingService unchanged.
 */
/**
 * The multi-answer facts taken from the verdict, or null when the question
 * carries no usable one yet (idle/checking/error, or a state that cannot
 * answer for the clicked option) so the caller can fall back wholesale.
 *
 * Returning null rather than guessing is the point: an unchecked pick is not
 * a wrong pick.
 */
export function authorizedMultiAnswerFacts(
  state: QuestionVerdictState | null,
  bindings: any[],
  clickedIndex: number,
  durableSet: Set<number>
): {
  clickState: any;
  correctIndices: number[];
  correctnessOf: (bi: number) => boolean | null;
} | null {
  const completed = allCorrectSelectedFromVerdict(state);
  if (!state || completed === null) return null;

  // TERMINAL ONLY. `correctOptionTexts` is empty for the whole of incomplete
  // play, so during partial selection there is no full set to read even here.
  const revealed =
    state.phase === 'resolved' || state.phase === 'expired'
      ? new Set(state.correctOptionTexts.map((t) => norm(t)))
      : null;

  const correctnessOf = (bi: number): boolean | null => {
    const text = bindings[bi]?.option?.text;
    if (revealed) return revealed.has(norm(text ?? ''));
    const own = selectedVerdictFor(state, text);
    return own !== undefined ? own : null;
  };

  // The clicked option is the one thing this must be sure about — it decides
  // whether the pick gets disabled. Unknown means defer, not "wrong".
  const clickedCorrect = correctnessOf(clickedIndex);
  if (clickedCorrect === null) return null;

  let remaining: number;
  if (completed) {
    remaining = 0;
  } else if (
    typeof state.remainingCorrectCount === 'number' &&
    state.remainingCorrectCount > 0
  ) {
    remaining = state.remainingCorrectCount;
  } else {
    return null; // not complete, yet cannot say what is outstanding
  }

  const correctIndices: number[] = [];
  if (revealed) {
    for (let bi = 0; bi < bindings.length; bi++) {
      if (correctnessOf(bi) === true) correctIndices.push(bi);
    }
  }

  let correctSelected = 0;
  let incorrectSelected = 0;
  for (const selIdx of durableSet) {
    const known = correctnessOf(selIdx);
    if (known === true) correctSelected++;
    else if (known === false) incorrectSelected++;
  }

  return {
    clickState: {
      clickedIndex,
      isClickedCorrect: clickedCorrect,
      correctSelected,
      incorrectSelected,
      remaining,
      correctIndices1Based: correctIndices.map((i) => i + 1)
    },
    correctIndices,
    correctnessOf
  };
}

/**
 * Per-binding updates with TRI-STATE correctness: an option that has neither
 * been picked nor been revealed stays unknown instead of being told it is
 * wrong. Consumers already test `=== true` for this reason — see
 * OptionBindings.isCorrect and option-lock-policy.applyAuthorizedCorrectness,
 * whose shape this mirrors.
 *
 * `highlight`/`showIcon` follow SELECTION only, exactly as before, so nothing
 * an untouched option renders depends on what the answer key says.
 */
export function buildAuthorizedBindingUpdates(
  bindings: any[],
  durableSet: Set<number>,
  disabledSet: Set<number>,
  correctnessOf: (bi: number) => boolean | null
): any[] {
  const updates: any[] = [];
  for (let bi = 0; bi < bindings.length; bi++) {
    const isInDurable = durableSet.has(bi);
    const known = correctnessOf(bi);
    updates.push({
      isSelected: isInDurable,
      isCorrect: known,
      disabled: disabledSet.has(bi),
      optionOverrides: {
        // Undefined, not false: this clears the bank's own flag off the copy
        // so it cannot stand in for a verdict that has not been given.
        correct: known ?? undefined,
        selected: isInDurable,
        highlight: isInDurable,
        showIcon: isInDurable
      }
    });
  }
  return updates;
}

/**
 * Apply the computed multi-answer binding updates: stamp isSelected/isCorrect/
 * disabled onto fresh binding refs, suppressing disabled on unselected options
 * when the question isn't fully answered yet (Q2/Q4 guard). Verbatim.
 */
export function applyMultiAnswerBindingUpdates(
  comp: AnswerProcessingHost,
  bindingUpdates: any[],
  suppressDisableForUnselected: boolean,
  durableSet: Set<number>
): void {
  comp.optionBindings.set(
    comp.optionBindings().map((ob: OptionBindings, bi: number) => {
      let disabledFinal = bindingUpdates[bi].disabled;
      if (
        suppressDisableForUnselected &&
        disabledFinal &&
        !durableSet.has(bi)
      ) {
        disabledFinal = false;
      }
      return {
        ...ob,
        isSelected: bindingUpdates[bi].isSelected,
        isCorrect: bindingUpdates[bi].isCorrect,
        disabled: disabledFinal,
        option: ob.option
          ? {
              ...ob.option,
              ...bindingUpdates[bi].optionOverrides
            }
          : ob.option
      };
    })
  );
}

/** Ensure the per-question disabled set exists and return it. Shared pattern. */
export function ensureDisabledSet(comp: AnswerProcessingHost, qIdx: number): Set<number> {
  if (!comp.disabledOptionsPerQuestion.has(qIdx)) {
    comp.disabledOptionsPerQuestion.set(qIdx, new Set<number>());
  }
  return comp.disabledOptionsPerQuestion.get(qIdx)!;
}

/** Restore _feedbackDisplay after the synchronous CD pass clears it (microtask). */
export function restoreFeedbackDisplayAfterCD(comp: AnswerProcessingHost): void {
  const savedFeedback = comp._feedbackDisplay;
  queueMicrotask(() => {
    comp._feedbackDisplay = savedFeedback;
    comp.cdRef.detectChanges();
  });
}
