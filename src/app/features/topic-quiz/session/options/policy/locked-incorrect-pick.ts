/**
 * Single-answer "attempted and incorrect" locking.
 *
 * `lockedIncorrectOptionIds` used to be filled only by the lock policy AFTER a correct pick (to lock the other options), so an
 * individual wrong pick was never recorded: nothing stopped it being selected again. The mouse was protected only by a CSS
 * `pointer-events: none`; the keyboard (native radio arrow keys), Narrator's Space (a UI Automation default action) and any other
 * path that raises the radio's `change` event were not guarded at all, and re-selecting such an option submitted it again.
 */

/**
 * The option to lock when the feedback anchor moves from `previousOptionId` to `newOptionId`: in a single-answer question a pick that
 * is followed by a pick of a DIFFERENT option was incorrect (a correct pick locks every other option), so its option is locked for the
 * rest of the attempt. Returns null when nothing is to be locked (multi-answer, a timer-expiry reveal, the same option, no previous pick).
 *
 * The option that was just picked is never locked here: it is the focused, checked radio, and disabling the focused control would
 * drop focus to the page. It is locked when the NEXT pick replaces it.
 */
export function incorrectPickToLock(input: {
  previousOptionId: number | null | undefined;
  newOptionId: number | null | undefined;
  singleAnswer: boolean;
  timerExpired: boolean;
}): number | null {
  const { previousOptionId, newOptionId, singleAnswer, timerExpired } = input;
  if (!singleAnswer || timerExpired) return null;
  if (previousOptionId == null || newOptionId == null) return null;
  if (previousOptionId === newOptionId) return null;
  return previousOptionId;
}

/**
 * Is this selection event an attempt to select a locked incorrect option again? The currently selected option is never one (re-selecting
 * what is already selected is a no-op), so a locked id only counts when the option is not the current selection.
 */
export function isLockedIncorrectReselection(
  locked: ReadonlySet<number> | null | undefined,
  optionId: number | null | undefined,
  isCurrentSelection: boolean
): boolean {
  if (!locked || optionId == null || isCurrentSelection) return false;
  return locked.has(optionId);
}
