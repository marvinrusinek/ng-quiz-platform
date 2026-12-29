import { incorrectPickToLock, isLockedIncorrectReselection } from './locked-incorrect-pick';

describe('incorrectPickToLock (which earlier pick becomes locked when the selection moves)', () => {
  const base = { previousOptionId: 102, newOptionId: 103, singleAnswer: true, timerExpired: false };

  it('single-answer: a pick followed by a DIFFERENT pick was incorrect, so its option is locked', () => {
    expect(incorrectPickToLock(base)).toBe(102);
  });

  it('never locks the option that was just picked (it is the focused, checked radio)', () => {
    expect(incorrectPickToLock({ ...base, previousOptionId: 103, newOptionId: 103 })).toBeNull();
  });

  it('nothing to lock on the very first pick of a question', () => {
    expect(incorrectPickToLock({ ...base, previousOptionId: undefined })).toBeNull();
    expect(incorrectPickToLock({ ...base, previousOptionId: null })).toBeNull();
  });

  it('multi-answer questions are untouched (their options toggle and have their own locking)', () => {
    expect(incorrectPickToLock({ ...base, singleAnswer: false })).toBeNull();
  });

  it('a timer-expiry reveal is untouched (it shows every option\'s feedback at once)', () => {
    expect(incorrectPickToLock({ ...base, timerExpired: true })).toBeNull();
  });

  it('needs both option ids', () => {
    expect(incorrectPickToLock({ ...base, newOptionId: undefined })).toBeNull();
    expect(incorrectPickToLock({ ...base, newOptionId: null })).toBeNull();
  });
});

describe('isLockedIncorrectReselection (a selection event for an option that was already attempted and incorrect)', () => {
  const locked = new Set<number>([102, 105]);

  it('refuses a locked option that is not the current selection, whatever raised the event', () => {
    expect(isLockedIncorrectReselection(locked, 102, false)).toBe(true);
    expect(isLockedIncorrectReselection(locked, 105, false)).toBe(true);
  });

  it('allows an option that was never locked (a new pick)', () => {
    expect(isLockedIncorrectReselection(locked, 101, false)).toBe(false);
    expect(isLockedIncorrectReselection(locked, 104, false)).toBe(false);
  });

  it('the current selection is never a re-selection', () => {
    expect(isLockedIncorrectReselection(locked, 102, true)).toBe(false);
  });

  it('an empty, missing or unknown lock set refuses nothing (a Restart / a new question clears the set)', () => {
    expect(isLockedIncorrectReselection(new Set<number>(), 102, false)).toBe(false);
    expect(isLockedIncorrectReselection(null, 102, false)).toBe(false);
    expect(isLockedIncorrectReselection(undefined, 102, false)).toBe(false);
    expect(isLockedIncorrectReselection(locked, undefined, false)).toBe(false);
    expect(isLockedIncorrectReselection(locked, null, false)).toBe(false);
  });
});
