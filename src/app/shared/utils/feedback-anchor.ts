/**
 * Feedback-anchor matching.
 *
 * `_feedbackDisplay` records which option currently shows inline feedback. It was
 * historically anchored by array index (`idx === displayIndex`), which is only
 * safe while the rendered order equals the canonical order. The render layer pins
 * "All of the above" LAST, so a pinned option's display index differs from its
 * canonical index — an index-only anchor would render feedback under the wrong
 * row (or double-render). Anchoring by optionId (identity) instead is
 * display-order-independent. We keep the index as a fallback for the rare case
 * where no optionId was captured (legacy/edge paths).
 */
export interface FeedbackAnchorRef {
  idx: number;
  optionId?: number | null;
}

/** True when the feedback anchor points at this option — by identity if available, else by index. */
export function feedbackAnchorMatches(
  anchor: FeedbackAnchorRef | null | undefined,
  optionId: number | null | undefined,
  displayIndex: number
): boolean {
  if (!anchor) return false;
  if (anchor.optionId != null && optionId != null) {
    return anchor.optionId === optionId;
  }
  return anchor.idx === displayIndex;
}

/** What a feedback box says about itself when it announces: which option it belongs to. */
export interface FeedbackEmissionOwner {
  optionId?: number | null;
  idx?: number | null;
}

/**
 * May this feedback box announce? Only the box that owns the CURRENT anchor may. The box under a PREVIOUS pick can still re-evaluate in
 * the change-detection pass that moves the anchor (the selection changed) and would speak the new answer's text a second time; its
 * anchor is no longer the live one, so its emission is dropped. With no anchor (timer-expiry reveals, restores) or an emission that
 * names no owner, nothing is filtered.
 */
export function isLiveFeedbackEmission(
  anchor: FeedbackAnchorRef | null | undefined,
  emission: FeedbackEmissionOwner
): boolean {
  if (!anchor) return true;
  if (emission.optionId == null && emission.idx == null) return true;
  return feedbackAnchorMatches(anchor, emission.optionId, emission.idx ?? -1);
}
