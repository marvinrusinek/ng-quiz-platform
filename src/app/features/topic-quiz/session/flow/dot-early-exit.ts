import { DotDecision } from './dot-scored-evaluation';
import { DotResolved, DotStatus } from './dot-class';

/**
 * Pure early-exit decisions of the dot status computation (moved out of QuizDotStatusService unchanged): refresh-restore,
 * fresh-at-Q1, the cache short-circuit, the early authoritative-correct and the current-question-without-selections restore.
 * Each takes the facts already read and returns a DotDecision (what to record); the service applies the writes.
 */

/** Booleans describing whether ANY answer-related state exists (all false = a brand-new quiz). */
export interface FreshQuizFacts {
  currentQuestionIndex: number;
  hasSelectedOptionServiceState: boolean;
  hasQuizServiceSelections: boolean;
  hasScoredQuestions: boolean;
  hasStoredUserAnswers: boolean;
  hasStateServiceActivity: boolean;
}

/** True only at question 1 of a quiz with no answer-related state anywhere. */
export function isQuizFreshAtQuestionOne(f: FreshQuizFacts): boolean {
  if (f.currentQuestionIndex !== 0) return false;
  return (
    !f.hasSelectedOptionServiceState &&
    !f.hasQuizServiceSelections &&
    !f.hasScoredQuestions &&
    !f.hasStoredUserAnswers &&
    !f.hasStateServiceActivity
  );
}

export interface RefreshOrFreshFacts {
  clickConfirmed: unknown;
  hasPendingOverride: boolean;
  hasActiveClick: boolean;
  isFresh: () => boolean;
}

/** Refresh-restore (a confirmed colour with no pending/active override), then fresh-at-Q1 -> pending. Both cache only. */
export function decideRefreshOrFresh(f: RefreshOrFreshFacts): DotDecision | null {
  if (
    (f.clickConfirmed === 'correct' || f.clickConfirmed === 'wrong') &&
    !f.hasPendingOverride &&
    !f.hasActiveClick
  ) {
    return { status: f.clickConfirmed };
  }
  if (f.isFresh()) return { status: 'pending' };
  return null;
}

export interface CachedShortCircuitFacts {
  hasCachedStatus: boolean;
  cached: DotStatus | undefined;
  isCurrent: boolean;
  forceRecompute: boolean;
  questionHasLiveSessionState: boolean;
  selectionCount: number;
}

/** A usable cached status (unless forceRecompute). Never writes: the value is already cached. */
export function decideCachedShortCircuit(f: CachedShortCircuitFacts): DotDecision | null {
  if (!f.hasCachedStatus || f.cached === undefined) return null;
  if (!f.forceRecompute && !f.isCurrent && f.cached === 'correct') {
    return { status: f.cached, skipCache: true };
  }
  if (
    !f.forceRecompute &&
    !f.isCurrent &&
    f.cached === 'pending' &&
    !f.questionHasLiveSessionState &&
    f.selectionCount === 0
  ) {
    return { status: f.cached, skipCache: true };
  }
  if (!f.forceRecompute && f.isCurrent && f.cached === 'pending') {
    return { status: f.cached, skipCache: true };
  }
  return null;
}

/** Early authoritative-correct for a NON-current question. */
export function decideEarlyAuthoritativeNonCurrent(f: { isCurrent: boolean; scoredValue: boolean | undefined }): DotDecision | null {
  return !f.isCurrent && f.scoredValue === true ? { status: 'correct' } : null;
}

export interface CurrentNoSelectionFacts {
  previousCached: DotStatus | undefined;
  persisted: () => unknown;
  clickConfirmed: unknown;
  sessionConfirmed: () => DotResolved | null;
  earnedVerdict: () => DotResolved | null;
}

/**
 * Current question with no live state and no selections: previous cache, persisted status, confirmed (cache + persist), session
 * (cache + persist), earned verdict, else pending. Always decides.
 */
export function decideCurrentNoSelection(f: CurrentNoSelectionFacts): DotDecision {
  if (f.previousCached === 'correct' || f.previousCached === 'wrong') {
    return { status: f.previousCached };
  }
  const local = f.persisted();
  if (local === 'correct' || local === 'wrong') return { status: local };

  if (f.clickConfirmed === 'correct' || f.clickConfirmed === 'wrong') {
    return { status: f.clickConfirmed, persist: true };
  }
  const sessionVal = f.sessionConfirmed();
  if (sessionVal) return { status: sessionVal, persist: true };

  const earned = f.earnedVerdict();
  if (earned) return { status: earned };
  return { status: 'pending' };
}
