import { inject, Service, signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';

import { SK_FINAL_RESULT } from '@shared/constants/session-keys';
import { toDurableFinalResult, type FinalResult } from '@shared/models';
import { swallow } from '@shared/utils/error-logging';
import { clearCompletedReview } from '@features/topic-quiz/session/data/completed-review-store.service';
import { QuizScoringService } from '@features/topic-quiz/session/data/quiz-scoring.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { hasResultsReachedMarker } from '@features/topic-quiz/session/state/results-reached-marker';

/**
 * The persisted result snapshot (sessionStorage `finalResult`). These helpers
 * are the ONLY readers/writers of that key. They are plain functions, not
 * service methods, so state services that must not depend on the store (it
 * depends on QuizService) can still clear the key — the same split as
 * `clearCompletedReview`.
 *
 * Every write and read goes through `toDurableFinalResult`, so an older build's
 * entry stops handing back an answer key and the authorized reveal never becomes
 * a durable answer cache.
 */
export function persistFinalResult(result: FinalResult): void {
  try {
    sessionStorage.setItem(
      SK_FINAL_RESULT,
      JSON.stringify(toDurableFinalResult(result))
    );
  } catch (err: unknown) {
    swallow('final-result-store.service.ts#persistFinalResult', err);
  }
}

export function readPersistedFinalResult(): FinalResult | null {
  try {
    const raw = sessionStorage.getItem(SK_FINAL_RESULT);
    if (!raw) return null;
    // Scrubbed on READ as well as on write, so entries persisted by earlier
    // builds stop handing back an answer key. Parsing never fails on them — the
    // summary fields are unchanged — the reveal is simply dropped.
    return toDurableFinalResult(JSON.parse(raw) as FinalResult);
  } catch (err: unknown) {
    console.error(
      'FinalResultStoreService: sessionStorage parse failed:',
      err
    );
    return null;
  }
}

export function clearPersistedFinalResult(): void {
  try {
    sessionStorage.removeItem(SK_FINAL_RESULT);
  } catch (err: unknown) {
    swallow('final-result-store.service.ts#clearPersistedFinalResult', err);
  }
}

/**
 * Single owner of the Topic Quiz final-result snapshot: the in-memory signal
 * and its sessionStorage copy. (Moved out of QuizService; behavior unchanged.)
 */
@Service()
export class FinalResultStoreService {
  private readonly quizService = inject(QuizService);
  private readonly scoringService = inject(QuizScoringService);

  readonly finalResultSig = signal<FinalResult | null>(null);
  readonly finalResult$ = toObservable(this.finalResultSig);

  getFinalResultSnapshot(): FinalResult | null {
    // Prefer in-memory snapshot, then sessionStorage (tab switch / reload safe).
    return this.finalResultSig() ?? readPersistedFinalResult();
  }

  /**
   * True when `quizId` has a legitimate completed result to show or record —
   * either a persisted/in-memory snapshot whose OWN `quizId` matches, or the
   * results-reached marker the real last-question flow writes for this exact
   * quiz+attempt, for a completion that hasn't been snapshotted yet. Used to
   * stop a direct or stale `/quiz/results/:quizId` navigation from borrowing
   * whatever quiz happens to be live in memory for a DIFFERENT id.
   */
  hasValidResultFor(quizId: string): boolean {
    if (!quizId) return false;

    const snapshot = this.getFinalResultSnapshot();
    if (snapshot?.quizId === quizId) return true;
    if (snapshot) return false; // a real snapshot exists, but for another quiz

    if (this.quizService.totalQuestions() <= 0) return false;
    const attemptId = this.scoringService.getCurrentAttemptId();
    if (!attemptId) return false;
    return hasResultsReachedMarker(quizId, () => attemptId);
  }

  clearFinalResult(): void {
    this.finalResultSig.set(null);
    clearCompletedReview();
    clearPersistedFinalResult();
  }

  /**
   * Backfills the persisted result snapshot's elapsed time from a known-good
   * LIVE reading (captured while the timer is still populated, on fresh
   * completion). The results-page builder can race the timer and store 0; this
   * lets the statistics view — which reads the live timer AFTER it's populated —
   * repair the snapshot so a later revisit shows the real elapsed time. No-op
   * for non-positive values or when there is no snapshot to patch.
   */
  patchFinalResultCompletionTime(completionTime: number): void {
    if (!(completionTime > 0)) return;
    const snapshot = this.getFinalResultSnapshot();
    if (!snapshot) return;
    if (snapshot.completionTime && snapshot.completionTime > 0) return;

    const patched: FinalResult = { ...snapshot, completionTime };
    if (this.finalResultSig()) this.finalResultSig.set(patched);
    try {
      sessionStorage.setItem(SK_FINAL_RESULT, JSON.stringify(patched));
    } catch (err: unknown) {
      swallow('final-result-store.service.ts#patchFinalResultCompletionTime', err);
    }
  }
}
