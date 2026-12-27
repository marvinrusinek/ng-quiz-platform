import { Service, signal, WritableSignal } from '@angular/core';

/**
 * Single owner of the per-question answer-resolution state: which questions are
 * RESOLVED, which multi-answer questions are COMPLETE, and which are PERFECT.
 * (Moved out of QuizService; behavior unchanged. It has no dependencies, so any
 * service, component or spec can inject it without pulling in QuizService.)
 *
 * Not to be confused with:
 *   - QuestionResolutionService (options/engine) — derives resolution FROM this
 *     state and the verdict; it owns no state.
 *   - QuizStateService — the persisted per-question DISPLAY state cache.
 */
@Service()
export class QuestionResolutionStateService {
  /**
   * SUPERSET completion: every required correct option has been selected.
   * Extra wrong picks do NOT clear it — that is the audited Topic Quiz rule.
   */
  /**
   * ── WHY THESE ARE SIGNALS ──────────────────────────────────────────
   *
   * These three were plain Maps, which was fine while every writer ran
   * synchronously on the click: the selection signals changed in the same turn,
   * so OnPush consumers re-rendered and happened to observe them.
   *
   * Completion now arrives ASYNCHRONOUSLY, from the authorized verdict. A plain
   * Map mutated in a subscription notifies nobody — the state was correct and
   * the DOM never looked again. That is what broke the option-item render
   * migration: grey-out, the visible score and the FET gate all read state that
   * had already arrived.
   *
   * Mutations must therefore produce a NEW Map identity. In-place `.set` on the
   * held Map would not notify, which is why the maps are private and reached
   * through the accessors below.
   */
  private readonly _multiAnswerCompletion = signal<
    ReadonlyMap<number, boolean>
  >(new Map());
  /** Reactive handle for computed/template use. */

  /**
   * PERFECT: completion AND nothing incorrect selected.
   *
   * Strictly stronger than completion, so a wrong extra leaves this false while
   * completion is true. That difference is what keeps a wrong pick's red repaint
   * instead of greying it out with the losers.
   */
  private readonly _multiAnswerPerfect = signal<ReadonlyMap<number, boolean>>(
    new Map()
  );

  /**
   * The user's answer interaction for this question has reached a resolved
   * state — single or multi, right or wrong.
   *
   * This is the broad fact most consumers of the legacy union actually wanted:
   * "has this question been answered?" It deliberately does NOT mean the answer
   * was correct, that a multi-answer question is complete or perfect, that
   * auto-reveal painted, or that the timer expired. Those are separate facts
   * with their own state.
   *
   * INVARIANTS (each strictly stronger than the next):
   *
   *     multiAnswerPerfect ⊆ multiAnswerCompletion ⊆ questionResolved
   *
   * so a single-answer question can be resolved while both multi states stay
   * false — which is exactly the distinction the old union could not express.
   */
  private readonly _questionResolved = signal<ReadonlyMap<number, boolean>>(
    new Map()
  );

  // ── Semantic accessors ─────────────────────────────────────────────
  // Reads are signal reads, so a consumer that calls one inside a computed or
  // an OnPush template is registered as a dependency and re-runs on arrival.

  isQuestionResolved(idx: number): boolean {
    return this._questionResolved().get(idx) === true;
  }
  isMultiAnswerComplete(idx: number): boolean {
    return this._multiAnswerCompletion().get(idx) === true;
  }
  isMultiAnswerPerfect(idx: number): boolean {
    return this._multiAnswerPerfect().get(idx) === true;
  }

  markQuestionResolved(idx: number): void {
    this.writeAnswerState(this._questionResolved, idx, true);
  }
  markMultiAnswerComplete(idx: number): void {
    this.writeAnswerState(this._multiAnswerCompletion, idx, true);
  }
  markMultiAnswerPerfect(idx: number): void {
    this.writeAnswerState(this._multiAnswerPerfect, idx, true);
  }

  /** New Map identity on every real change; a no-op write must not churn CD. */
  private writeAnswerState(
    target: WritableSignal<ReadonlyMap<number, boolean>>,
    idx: number,
    value: boolean
  ): void {
    if (target().get(idx) === value) return;
    const next = new Map(target());
    next.set(idx, value);
    target.set(next);
  }

  /** Clear one question's answer state across all three, on one boundary. */
  clearAnswerStateAt(idx: number): void {
    for (const target of [
      this._questionResolved,
      this._multiAnswerCompletion,
      this._multiAnswerPerfect
    ]) {
      if (!target().has(idx)) continue;
      const next = new Map(target());
      next.delete(idx);
      target.set(next);
    }
  }

  /** Clear every question's answer state (quiz reset / switch). */
  clearAllAnswerState(): void {
    for (const target of [
      this._questionResolved,
      this._multiAnswerCompletion,
      this._multiAnswerPerfect
    ]) {
      if (target().size === 0) continue;
      target.set(new Map());
    }
  }
}
