import { DotResolved, DotStatus } from './dot-class';

/**
 * Pure decision for the scored-status phase of the progress dots (moved out of QuizDotStatusService unchanged). It takes the
 * facts already read and returns WHAT to record; the service applies the writes (persisted status, pending override, cache).
 * Facts that cost a storage read are thunks, read only when the ladder reaches them.
 */

/** What to record for a dot. The cache is written with `status` (unless `skipCache`); `persist` and `pendingOverride` are the extra writes. */
export interface DotDecision {
  status: DotStatus;
  /** Also write the persisted dot status (only ever a resolved status). */
  persist?: boolean;
  /** Also set the pending override to this value. */
  pendingOverride?: DotResolved;
  /** Do NOT write the cache (the bare unresolved 'pending' fallthrough never did). */
  skipCache?: boolean;
}

export interface ScoredDotFacts {
  index: number;
  currentQuestionIndex: number;
  selectionCount: number;
  questionHasLiveSessionState: boolean;
  pendingOverrideStatus: DotResolved | undefined;
  activeClickStatus: DotResolved | undefined;
  previousCached: DotStatus | undefined;
  hasScoredState: boolean;
  hasAuthoritativeCorrectState: boolean;
  /** questionCorrectness for this question's scoring key. */
  scoredValue: boolean | undefined;
  evaluatedStatus: boolean | null;
  hasOptimisticCorrectSelection: boolean;
  localStatus: DotResolved | null;
  isLiveMultiAnswerQuestion: boolean;
  clickConfirmed: unknown;
  lastClickedCorrect: boolean | undefined;
  sessionConfirmed: () => DotResolved | null;
  earnedVerdict: () => DotResolved | null;
}

const persisted = (status: DotResolved): DotDecision => ({ status, persist: true });
const cached = (status: DotStatus): DotDecision => ({ status });

/** Live-multi active/pending and current-question pending overrides. */
function decideOverride(f: ScoredDotFacts): DotDecision | null {
  if (f.isLiveMultiAnswerQuestion && f.activeClickStatus) {
    return { status: f.activeClickStatus, persist: true, pendingOverride: f.activeClickStatus };
  }
  if (f.isLiveMultiAnswerQuestion && f.pendingOverrideStatus) {
    return persisted(f.pendingOverrideStatus);
  }
  if (f.pendingOverrideStatus && f.index === f.currentQuestionIndex) {
    return persisted(f.pendingOverrideStatus);
  }
  return null;
}

/** Current question with eval-false: trust the per-click confirmed / last-clicked correct over the aggregate evaluation. */
function decideCurrentEvalFalse(f: ScoredDotFacts): DotDecision {
  if (f.clickConfirmed === 'correct') return persisted('correct');
  if (f.lastClickedCorrect === true) return persisted('correct');
  return persisted('wrong');
}

/** Selection-driven branches: optimistic-correct, local-wrong, live-multi/non-current correct, eval-false. */
function decideSelection(f: ScoredDotFacts): DotDecision | null {
  const hasSelectionState = f.questionHasLiveSessionState || f.selectionCount > 0;
  if (f.hasOptimisticCorrectSelection) return persisted('correct');

  if (f.localStatus === 'wrong' && f.evaluatedStatus !== true && !f.hasAuthoritativeCorrectState) {
    // Don't return 'wrong' if the most recent click was correct.
    return f.clickConfirmed === 'correct' ? persisted('correct') : cached('wrong');
  }
  if (f.index === f.currentQuestionIndex && f.isLiveMultiAnswerQuestion && f.localStatus === 'correct') {
    return cached('correct');
  }
  if (f.index !== f.currentQuestionIndex && f.localStatus === 'correct' && hasSelectionState) {
    return cached('correct');
  }
  if (f.index === f.currentQuestionIndex && f.evaluatedStatus === false && hasSelectionState) {
    return decideCurrentEvalFalse(f);
  }
  return null;
}

/** Authoritative-correct, evaluated, and non-current persisted branches. */
function decideAuthoritative(f: ScoredDotFacts): DotDecision | null {
  if (f.hasAuthoritativeCorrectState) return persisted('correct');
  if (f.evaluatedStatus === true || f.evaluatedStatus === false) {
    return persisted(f.evaluatedStatus ? 'correct' : 'wrong');
  }
  if (f.index !== f.currentQuestionIndex && f.localStatus === 'correct') return cached(f.localStatus);
  if (f.index !== f.currentQuestionIndex && (f.scoredValue === true || f.scoredValue === false)) {
    return persisted(f.scoredValue ? 'correct' : 'wrong');
  }
  return null;
}

/** No-scored-state, no-eval restore: previous cache, persisted, confirmed, earned verdict, else pending. */
export function decideUnscoredNoEval(f: ScoredDotFacts): DotDecision {
  if (f.previousCached === 'correct' || f.previousCached === 'wrong') return cached(f.previousCached);
  if (f.localStatus === 'correct' || f.localStatus === 'wrong') return cached(f.localStatus);
  if (f.clickConfirmed === 'correct' || f.clickConfirmed === 'wrong') return cached(f.clickConfirmed);
  const earned = f.earnedVerdict();
  if (earned) return cached(earned);
  return cached('pending');
}

/** Unscored fallbacks: a no-eval restore, a non-current local-correct, a final eval pass, then confirmed / session, earned, 'pending'. */
function decideUnscoredFallback(f: ScoredDotFacts): DotDecision {
  if (!f.hasScoredState && f.evaluatedStatus === null) return decideUnscoredNoEval(f);
  if (f.localStatus === 'correct' && f.index !== f.currentQuestionIndex) return cached(f.localStatus);
  if (f.evaluatedStatus === true || f.evaluatedStatus === false) {
    return persisted(f.evaluatedStatus ? 'correct' : 'wrong');
  }
  if (f.clickConfirmed === 'correct' || f.clickConfirmed === 'wrong') return cached(f.clickConfirmed);
  const sessionVal = f.sessionConfirmed();
  if (sessionVal) return cached(sessionVal);
  const earned = f.earnedVerdict();
  if (earned) return cached(earned);
  return { status: 'pending', skipCache: true };
}

/** overrides -> selection-based -> authoritative -> unscored fallbacks. */
export function decideScoredDot(f: ScoredDotFacts): DotDecision {
  return decideOverride(f) ?? decideSelection(f) ?? decideAuthoritative(f) ?? decideUnscoredFallback(f);
}
