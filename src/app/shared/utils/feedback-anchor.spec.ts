import { feedbackAnchorMatches, isLiveFeedbackEmission } from './feedback-anchor';

describe('feedbackAnchorMatches', () => {
  it('returns false for a null/undefined anchor', () => {
    expect(feedbackAnchorMatches(null, 5, 0)).toBe(false);
    expect(feedbackAnchorMatches(undefined, 5, 0)).toBe(false);
  });

  it('matches by optionId (identity) regardless of display index', () => {
    const anchor = { idx: 2, optionId: 42 };
    // Pinned AOTA: canonical idx 2, now rendered at display index 3.
    expect(feedbackAnchorMatches(anchor, 42, 3)).toBe(true);
    // A different option sitting at the anchor's old canonical index must NOT match.
    expect(feedbackAnchorMatches(anchor, 99, 2)).toBe(false);
  });

  it('falls back to index when no optionId is tracked', () => {
    const anchor = { idx: 1 };
    expect(feedbackAnchorMatches(anchor, 7, 1)).toBe(true);
    expect(feedbackAnchorMatches(anchor, 7, 2)).toBe(false);
  });

  it('falls back to index when the option has no id', () => {
    const anchor = { idx: 1, optionId: 7 };
    expect(feedbackAnchorMatches(anchor, null, 1)).toBe(true);
    expect(feedbackAnchorMatches(anchor, undefined, 2)).toBe(false);
  });
});

describe('isLiveFeedbackEmission (only the box that owns the live anchor may announce)', () => {
  const anchor = { idx: 0, optionId: 101 };

  it('lets the box that owns the anchor announce', () => {
    expect(isLiveFeedbackEmission(anchor, { optionId: 101, idx: 0 })).toBe(true);
  });

  it('drops the box under a PREVIOUS pick once the anchor has moved (the stale re-evaluation)', () => {
    expect(isLiveFeedbackEmission(anchor, { optionId: 102, idx: 1 })).toBe(false);
  });

  it('matches by identity first, falling back to the display index only when no option id is known', () => {
    expect(isLiveFeedbackEmission({ idx: 3, optionId: 105 }, { optionId: 105, idx: 4 })).toBe(true); // pinned option: index differs
    expect(isLiveFeedbackEmission({ idx: 2 }, { idx: 2 })).toBe(true);
    expect(isLiveFeedbackEmission({ idx: 2 }, { idx: 3 })).toBe(false);
  });

  it('filters nothing without an anchor (timer-expiry reveals, restores) or when the box names no owner', () => {
    expect(isLiveFeedbackEmission(null, { optionId: 7, idx: 7 })).toBe(true);
    expect(isLiveFeedbackEmission(undefined, { optionId: 7 })).toBe(true);
    expect(isLiveFeedbackEmission(anchor, {})).toBe(true);
    expect(isLiveFeedbackEmission(anchor, { optionId: null, idx: null })).toBe(true);
  });
});
