import { signal } from '@angular/core';

import { swallow } from '@shared/utils/error-logging';

/** The three sessionStorage keys of the saved progress. The names are the persisted format of existing sessions: never rename them. */
export const PROGRESS_STORAGE_KEYS = {
  percent: 'quizProgress',
  quizId: 'quizProgressQuizId',
  indices: 'answeredQuestionIndices'
} as const;

/** Removes the three saved-progress keys (a missing or blocked storage is ignored). */
export function clearPersistedProgress(): void {
  try {
    sessionStorage.removeItem(PROGRESS_STORAGE_KEYS.indices);
    sessionStorage.removeItem(PROGRESS_STORAGE_KEYS.percent);
    sessionStorage.removeItem(PROGRESS_STORAGE_KEYS.quizId);
  } catch (err: unknown) {
    swallow('quiz-progress.ts', err);
  }
}

/**
 * The quiz PROGRESS state of ONE quiz component: which questions count as answered, and the percentage shown in the progress bar.
 * One instance per component (never a root service), so a new quiz page always starts with an empty one; it holds no subscription,
 * timer or listener, so there is nothing to tear down.
 *
 * Not `QuizStateService._answeredQuestionIndices`: that set gates explanations and behaves differently across a refresh. They stay separate.
 *
 * `percent` is a stored signal, not a `computed`: several paths set it to 0 without clearing the answered set (a quiz switch, a stale-progress
 * clear) and a restore writes the saved value as is, so it is not always `round(answered / total * 100)`.
 */
export class QuizProgress {
  /** The percentage shown in the progress bar (0 to 100). */
  readonly percent = signal(0);

  private readonly answered = new Set<number>();

  get size(): number {
    return this.answered.size;
  }

  has(index: number): boolean {
    return this.answered.has(index);
  }

  /** The answered indices, in the order they were added. */
  indices(): number[] {
    return [...this.answered];
  }

  add(index: number): void {
    this.answered.add(index);
  }

  /** Counts every question that has at least one committed selection (entries with no selections or a negative index are ignored). */
  addFromSelections(map: Iterable<[number, unknown]> | null | undefined): void {
    if (!map) return;
    for (const [index, selections] of map) {
      if (Array.isArray(selections) && selections.length > 0 && index >= 0) {
        this.answered.add(index);
      }
    }
  }

  /**
   * Counts a question as answered. The live index wins over the passed one when it is a valid index (the passed index can lag a navigation
   * by a layer or two); every question with a committed selection counts too, however the call got here. A selection source that throws is
   * ignored.
   */
  markAnswered(
    index: number,
    liveIndex: number | undefined,
    selections: () => Iterable<[number, unknown]> | null | undefined
  ): void {
    const effective =
      typeof liveIndex === 'number' && Number.isFinite(liveIndex) && liveIndex >= 0 ? liveIndex : index;
    if (effective >= 0) this.answered.add(effective);
    try {
      this.addFromSelections(selections());
    } catch (err: unknown) {
      swallow('quiz-progress.ts', err);
    }
  }

  /** Recomputes the percentage and, when the total is known, persists it. Reports whether it did. */
  refresh(total: number, quizId: string): boolean {
    if (!this.recompute(total)) return false;
    this.persist(quizId);
    return true;
  }

  /** Recomputes the percentage from the answered count. An unknown total (0 or less) changes nothing and reports `false`. */
  recompute(total: number): boolean {
    if (total <= 0) return false;
    this.percent.set(Math.round((this.answered.size / total) * 100));
    return true;
  }

  /** Writes the percent, the quiz id and the indices to sessionStorage (the format existing sessions already hold). */
  persist(quizId: string): void {
    try {
      sessionStorage.setItem(PROGRESS_STORAGE_KEYS.percent, String(this.percent()));
      sessionStorage.setItem(PROGRESS_STORAGE_KEYS.quizId, quizId);
      sessionStorage.setItem(PROGRESS_STORAGE_KEYS.indices, JSON.stringify(this.indices()));
    } catch (err: unknown) {
      console.error('Failed to persist quiz progress to sessionStorage:', err);
    }
  }

  /** Seeds the set from confirmed dot statuses (only `correct` and `wrong` count) and, if anything is answered, sets the percentage. */
  seedFromConfirmedStatus(statuses: Iterable<[number, string]>, total: number): void {
    for (const [index, status] of statuses) {
      if (status === 'correct' || status === 'wrong') this.answered.add(index);
    }
    if (this.answered.size > 0) {
      this.percent.set(Math.round((this.answered.size / total) * 100));
    }
  }

  /**
   * Restores the saved progress of THIS quiz, but only while nothing is set yet and the start is not a fresh one from Results. The percent is
   * applied as saved (when it parses to more than 0) before the indices are read; a corrupt indices entry is ignored.
   */
  restoreSaved(quizId: string, freshFromResults: boolean): void {
    if (this.percent() !== 0 || freshFromResults) return;
    try {
      const savedQuizId = sessionStorage.getItem(PROGRESS_STORAGE_KEYS.quizId);
      const savedProgress = sessionStorage.getItem(PROGRESS_STORAGE_KEYS.percent);
      if (savedQuizId === quizId && savedProgress) {
        const parsed = parseInt(savedProgress, 10);
        if (!isNaN(parsed) && parsed > 0) this.percent.set(parsed);
        const savedIndices = sessionStorage.getItem(PROGRESS_STORAGE_KEYS.indices);
        if (savedIndices) {
          for (const index of JSON.parse(savedIndices) as number[]) this.answered.add(index);
        }
      }
    } catch (err: unknown) {
      swallow('quiz-progress.ts', err);
    }
  }

  /** Sets the percentage to 0 and keeps the answered set (what a quiz switch and a stale-progress clear have always done). */
  resetPercent(): void {
    this.percent.set(0);
  }

  /** Empties the answered set and sets the percentage to 0. Does not touch sessionStorage. */
  clear(): void {
    this.answered.clear();
    this.percent.set(0);
  }
}
