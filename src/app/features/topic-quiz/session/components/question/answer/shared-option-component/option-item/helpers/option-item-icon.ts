import { getExpiredRevealClasses } from './option-item-classes';
import type { OptionItemFacts } from './option-item-facts';

/**
 * Whether an option item shows its check / cross icon, and which one, decided from its facts. Moved out of OptionItemComponent unchanged.
 */
export function getOptionIcon(v: OptionItemFacts): string {
  // Interview Mode: never reveal correct/incorrect icons during the interview.
  if (v.feedbackPolicy.isDeferred()) {
    return '';
  }
  // AUTO-REVEAL backup: persistent custom flag wins over any state that
  // might wipe option.showIcon (mirrors the backup in
  // getOptionBackgroundColor that paints the green background).
  if (
    v.binding()?._autoRevealedCorrect === true ||
    v.binding()?.option?._autoRevealedCorrect === true
  ) {
    return 'check';
  }
  // An expired question shows its icons from the authorized verdict too (check on every authorized correct option, cross on the player's own wrong picks).
  const expiredClasses = getExpiredRevealClasses(v, {});
  if (expiredClasses?.['correct-option']) return 'check';
  if (expiredClasses?.['incorrect-option']) return 'close';
  if (v.isTimerStamped()) {
    return v.isStampedCorrect() ? 'check' : 'close';
  }
  if (shouldShowFeedback(v) || v.shouldShowCorrectOnTimeout()) {
    // SAME COLLAPSE AS THE BACKGROUND. `shouldShowFeedback()` is true from the
    // moment the option is highlighted — the click, not the verdict — so a
    // two-state read stamped the ✗ on a correct pick for the whole pending
    // window. Unknown shows no verdict icon and falls through below.
    //
    // NOT redundant with binding().optionIcon, which now uses the same
    // authority: that snapshot is written by updateBindingSnapshots, and
    // verdict ARRIVAL does not call it — repaintOnVerdictArrival only
    // re-spreads binding refs. So the snapshot still reads empty from the
    // pending pass, and this live read is what actually shows the ✓ once the
    // verdict lands. Deleting it would mean no icon ever appears.
    const iconCorrectness = v.currentOptionCorrectness();
    if (iconCorrectness === true) return 'check';
    if (iconCorrectness === false) return 'close';
  }
  return v.binding().optionIcon || '';
}

export function shouldShowIcon(v: OptionItemFacts): boolean {
  // Interview Mode: no correctness icons during the interview.
  if (v.feedbackPolicy.isDeferred()) {
    return false;
  }
  // AUTO-REVEAL backup: persistent custom flag wins over downstream
  // pipelines that wipe option.showIcon back to false (mirrors the
  // backup in getOptionBackgroundColor that paints the green background).
  if (
    v.binding()?._autoRevealedCorrect === true ||
    v.binding()?.option?._autoRevealedCorrect === true
  ) {
    return true;
  }
  // An expired question shows its icons from the authorized verdict (every authorized correct option, and the player's own wrong picks), live or on a revisit.
  const expiredClasses = getExpiredRevealClasses(v, {});
  if (expiredClasses?.['correct-option'] || expiredClasses?.['incorrect-option'])
    return true;
  if (v.isTimerStamped()) {
    if (v.isStampedCorrect()) return true;
    return !!v.binding()?.isSelected || v.state.wasSelected;
  }
  if (v.isTimerExpiredForThisQuestion()) {
    // Show icon for correct options AND for any option the user
    // actually selected (so a selected wrong answer keeps its X).
    if (v.shouldShowCorrectOnTimeout()) return true;
    return (
      v.binding()?.isSelected ||
      !!v.binding()?.option?.highlight ||
      v.state.wasSelected ||
      v.isSelectedForCurrentQuestion()
    );
  }

  // Hard Guard: On refresh (user hasn't clicked), ONLY trust the
  // authoritative saved selection state. The binding flags
  // (highlight, showIcon, isSelected) can be transiently set by
  // processOptionBindings / synchronizeOptionBindings before
  // rehydrate clears them, causing a flash. _wasSelected is only
  // true after a live user click, so it's safe.
  if (!v.state.userHasClicked && !v.state.wasSelected) {
    // During LIVE interaction (user clicked a sibling, not this option),
    // the click pipeline (OIS/OUS/SOC backstop) authoritatively sets
    // b.option.showIcon=false on non-clicked, non-history options.
    // Trust that flag to prevent service-level false positives from
    // effectiveId collisions or stale entries.
    // On refresh/initial-load, showIcon is typically undefined (not
    // explicitly false), so the service check below still runs.
    if (v.binding()?.option?.showIcon === false) return false;

    // No live click this session → only show icon if a saved
    // selection actually matches this exact binding position.
    return v.isSelectedForCurrentQuestion();
  }

  const hasAnyPerBindingSignal =
    v.binding()?.option?.showIcon === true ||
    v.binding()?.isSelected === true ||
    !!v.binding()?.option?.highlight ||
    v.state.wasSelected;
  if (!hasAnyPerBindingSignal) {
    if (v.binding()?.disabled === true) return false;
    if (!v.isSelectedForCurrentQuestion()) return false;
  }

  return v.shouldHighlightOption();
}

export function shouldShowFeedback(v: OptionItemFacts): boolean {
  // Interview Mode: correctness feedback is deferred until submission.
  if (v.feedbackPolicy.isDeferred()) return false;
  if (v.isTimerStamped()) return true;
  return v.shouldHighlightOption() || v.shouldShowCorrectOnTimeout();
}
