/**
 * Pure progress-dot CSS class decision (moved out of QuizDotStatusService.getDotClass unchanged). The service reads the facts;
 * the precedence ladders live here. Facts that cost a storage read are thunks so they are read only when the ladder reaches them.
 */
export type DotResolved = 'correct' | 'wrong';
export type DotStatus = DotResolved | 'pending';

/** True for a RESOLVED dot status ('correct' / 'wrong'), narrowing unknown storage/map values. */
export function isResolved(value: unknown): value is DotResolved {
  return value === 'correct' || value === 'wrong';
}

/** A confirmed click status is more authoritative than a recomputed 'pending', or a recomputed 'wrong' when the click was correct. */
export function reconcileWithConfirmed(status: DotStatus, confirmed: unknown): DotStatus {
  if (isResolved(confirmed)) {
    if (status === 'pending' || (status === 'wrong' && confirmed === 'correct')) {
      return confirmed;
    }
  }
  return status;
}

export interface CurrentDotFacts {
  lastClickedCorrect: boolean | undefined;
  activeClick: DotResolved | undefined;
  pendingOverride: DotResolved | undefined;
  hasInteracted: boolean;
  clickConfirmed: unknown;
  earnedVerdict: () => DotResolved | null;
  timerExpired: boolean;
  cached: DotStatus | undefined;
  persisted: () => unknown;
}

/** The class of the question that is currently open ("<status> current", "pending", or "current"). */
export function currentDotClass(f: CurrentDotFacts): string {
  if (f.lastClickedCorrect !== undefined) {
    return `${f.lastClickedCorrect ? 'correct' : 'wrong'} current`;
  }
  if (f.activeClick) return `${f.activeClick} current`;
  if (f.pendingOverride) return `${f.pendingOverride} current`;

  if (!f.hasInteracted) {
    // On refresh, interaction state is lost: clickConfirmedDotStatus (from sessionStorage), then the AUTHORIZED verdict
    // (TODO #80/#81) still say how the question was judged.
    if (isResolved(f.clickConfirmed)) {
      return `${f.clickConfirmed} current`;
    }
    const earned = f.earnedVerdict();
    if (earned) return `${earned} current`;
    if (f.timerExpired) return 'pending';
    return 'current';
  }

  if (f.cached && f.cached !== 'pending') return `${f.cached} current`;

  const persisted = f.persisted();
  if (isResolved(persisted)) {
    return `${persisted} current`;
  }

  // TODO #81: the interaction state survived the refresh but nothing else did.
  const earnedInteracted = f.earnedVerdict();
  if (earnedInteracted) return `${earnedInteracted} current`;

  if (f.timerExpired) return 'pending';
  return 'current';
}

export interface NonCurrentDotFacts {
  timerExpired: boolean;
  scoredCorrect: boolean | undefined;
  persisted: unknown;
  clickConfirmed: unknown;
  sessionConfirmed: unknown;
}

/** Outcome of the non-current ladder: a class, plus an adoption request, or null = fall back to the full status computation. */
export interface NonCurrentDotOutcome {
  cls: string;
  /** Set when the status came from the session value: the caller adopts it into clickConfirmedDotStatus. */
  adoptConfirmed?: DotResolved;
}

export function nonCurrentDotClass(f: NonCurrentDotFacts): NonCurrentDotOutcome | null {
  if (f.timerExpired) return { cls: 'pending' };
  // 1. Ground truth: questionCorrectness
  if (f.scoredCorrect === true) return { cls: 'correct' };
  // 2. Persisted dot status (localStorage)
  if (f.persisted === 'correct') return { cls: 'correct' };
  // 3. clickConfirmedDotStatus (in-memory, then the sessionStorage fallback)
  if (f.clickConfirmed) return { cls: f.clickConfirmed as string };
  if (isResolved(f.sessionConfirmed)) {
    return { cls: f.sessionConfirmed, adoptConfirmed: f.sessionConfirmed };
  }
  // 4. Explicit wrong from scoring
  if (f.scoredCorrect === false) return { cls: 'wrong' };
  if (f.persisted === 'wrong') return { cls: 'wrong' };
  return null;
}
