import { Service, inject } from '@angular/core';
import type { FeedbackConfigHost, RehydrationHost } from './binding-host';
import type { InlineFeedbackServices } from './inline-feedback-config';
import { OptionClickHandlerService } from '../option-click-handler.service';
import { FeedbackService } from '@features/topic-quiz/session/services/feedback/feedback.service';
import {
  applyFeedbackDisplay
} from './inline-feedback-config';

import {
  Option
} from '@shared/models';
import { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';

import { SK_SEL_Q } from '@shared/constants/session-keys';

import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { QuestionResolutionService } from '../question-resolution.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';

import {
  authorizedCorrectTexts,
  verdictStateForDisplayIndex
} from '@features/topic-quiz/session/services/verdict/authorized-correctness';

import { norm } from '@shared/utils/text-norm';
import { OptionLockStateService } from '@features/topic-quiz/session/state/option-lock-state.service';

type RehydrationTarget = RehydrationHost & FeedbackConfigHost;

/**
 * Restores an answered question after a refresh or a revisit: loads the saved picks (selection service, storage or the earned verdict), matches them to the bindings and repaints them (perfect, wrong picks, partial, expired). It owns the once-per-question wrong-pick message memory. Moved out of SharedOptionBindingService unchanged.
 */
@Service()
export class BindingRehydrationService {
  private questionResolution = inject(QuestionResolutionService);
  private quizService = inject(QuizService);
  private selectedOptionService = inject(SelectedOptionService);
  private readonly lockState = inject(OptionLockStateService);
  private selectionMessageService = inject(SelectionMessageService);
  private verdicts = inject(QuestionVerdictService);
  private clickHandler = inject(OptionClickHandlerService);
  private feedbackService = inject(FeedbackService);

  /** Questions whose restored wrong single-answer pick already asked the selection-message logic for its message. */
  private readonly singleWrongMessageAsked = new Set<string>();

  rehydrateUiFromState(comp: RehydrationHost & FeedbackConfigHost, _reason: string): void {
    try {
      // Guard: skip if the user has already clicked or bindings are frozen.
      if (comp.hasUserClicked() || comp.freezeOptionBindings()) return;

      this.clearAllOptionVisualState(comp);

      const qIndex = comp.resolveCurrentQuestionIndex();
      const saved = this.loadSavedSelections(qIndex, comp);
      if (!saved.length) return;

      const savedByIndex = this.buildSavedByIndex(comp, saved, qIndex);
      if (savedByIndex.size === 0) return;

      const _res = this.questionResolution.resolveQuestionState(qIndex, {
        includeSelections: false
      });
      // A question rebuilt from its earned verdict (page refresh, selections cleared). Rebuilt with NOTHING wrong picked it is perfect
      // by construction (the signals above cannot say so here: they skip the selections, and the perfect flag and score map are
      // in-memory only). Rebuilt WITH a wrong pick it is resolved but NOT perfect: it is repainted pick by pick from each pick's own
      // verdict, and is never classified as perfect (nothing about scoring or the perfect flag is touched).
      const fromVerdict = saved.some(
        (s: any) => s?._fromEarnedVerdict === true
      );
      const partialFromVerdict =
        fromVerdict && saved.some((s: any) => s?._restorePartial === true);
      const resolvedWithWrongPick =
        fromVerdict &&
        !partialFromVerdict &&
        saved.some((s: any) => s?._hasWrongPick === true);
      const singleWrongFromVerdict =
        fromVerdict && saved.some((s: any) => s?._restoreSingleWrong === true);
      const wasPerfect =
        _res.fullyResolvedCorrect ||
        (fromVerdict &&
          !partialFromVerdict &&
          !resolvedWithWrongPick &&
          !singleWrongFromVerdict);

      // A perfect revisit is a TERMINAL state, so the correct set is
      // legitimately disclosable here — this is the one place the restore path
      // may ask for it. Null when no verdict was recorded (a revisit in a fresh
      // session), which the restore methods handle without touching the bank.
      const authorizedCorrect = wasPerfect
        ? authorizedCorrectTexts(this.quizService, qIndex, this.verdicts)
        : null;

      if (saved.some((s: any) => s?._restoreExpired === true)) {
        // TODO #81: an expired question refreshed: only the player's own pick is flagged (red comes from the timer-expired painting, the reveal and the
        // lock are already restored by the timer); nothing is unlocked and no other option is touched.
        this.markExpiredPicks(comp, savedByIndex);
      } else if (singleWrongFromVerdict && !_res.fullyResolvedCorrect) {
        // A wrong single-answer pick: red, its radio selected and locked, every other option open for the retry.
        this.restoreResolvedWithWrongPicks(comp, savedByIndex, true);
        this.unlockQuestionOptions(qIndex);
        // The selection message comes from the existing logic, asked ONCE per restore: it counts wrong clicks per question.
        const onceKey = `${this.quizService.quizId ?? ''}:${qIndex}`;
        if (!this.singleWrongMessageAsked.has(onceKey)) {
          this.singleWrongMessageAsked.add(onceKey);
          this.refreshSelectionMessage(comp, qIndex);
        }
      } else if (partialFromVerdict && !_res.fullyResolvedCorrect) {
        this.restoreResolvedWithWrongPicks(comp, savedByIndex, true);
        this.unlockQuestionOptions(qIndex);
        // The restored picks must count in the NEXT submission, or the server (which judges the whole selection) never sees them and the
        // question cannot be completed. The revisit snapshot is the existing record of "picks made before, not in the live selection":
        // multi-answer submissions union it with the new pick, exactly as when a partial question is revisited.
        this.selectedOptionService.captureRevisitDisplay(
          qIndex,
          saved.map((s: any) => s?.text).filter((t: any) => !!t)
        );
        // And the live selection the next click builds on (which treats a selection without durable clicks as stale after a refresh):
        // the restored picks are the player's own earlier clicks, so the next one extends them instead of replacing them.
        const restoredIdx = saved
          .map((s: any) => s?.displayIndex)
          .filter((i: any) => Number.isFinite(Number(i)))
          .map(Number);
        if (restoredIdx.length > 0 && comp._multiSelectByQuestion) {
          comp._multiSelectByQuestion.set(qIndex, new Set<number>(restoredIdx));
        }
        this.selectedOptionService.setSelectedOptionsForQuestion(
          qIndex,
          saved.map((s: any) => ({ ...s }))
        );
        this.refreshSelectionMessage(comp, qIndex);
      } else if (resolvedWithWrongPick && !_res.fullyResolvedCorrect) {
        this.restoreResolvedWithWrongPicks(comp, savedByIndex);
      } else {
        this.restoreOptionsToDisplay(
          comp,
          savedByIndex,
          wasPerfect,
          authorizedCorrect
        );
        if (!wasPerfect) this.unlockQuestionOptions(qIndex);
        this.restoreOptionBindings(
          comp,
          savedByIndex,
          wasPerfect,
          authorizedCorrect
        );
      }
      applyFeedbackDisplay(this.feedbackCtx, comp, saved, savedByIndex, qIndex);

      if (comp.optionBindings()?.length) {
        comp.optionBindings.set(
          comp
            .optionBindings()
            .map((b: OptionBindings) => ({ ...b, option: { ...b.option } }))
        );
      }
      if (comp.rebuildShowFeedbackMapFromBindings)
        comp.rebuildShowFeedbackMapFromBindings();
      comp.cdRef?.markForCheck?.();
    } catch (err: unknown) {
      console.error('rehydrateUiFromState failed:', err);
    }
  }

  /** Clear all visual selection state on bindings and optionsToDisplay (clean slate). Extracted verbatim. */
  private clearAllOptionVisualState(comp: RehydrationHost & FeedbackConfigHost): void {
    if (comp.optionBindings()?.length) {
      for (const b of comp.optionBindings()) {
        b.isSelected = false;
        b.checked = false;
        if (b.option) {
          b.option.selected = false;
          b.option.highlight = false;
          b.option.showIcon = false;
        }
      }
    }
    if (comp.optionsToDisplay?.length) {
      for (const opt of comp.optionsToDisplay) {
        opt.selected = false;
        opt.highlight = false;
        opt.showIcon = false;
      }
    }
    comp.cdRef?.markForCheck?.();
  }

  /**
   * Load the saved selections for a question: durable sel_Q* sessionStorage
   * first (cleanest source), falling back to the merged selection service only
   * when sel_Q* is empty (single-answer wrong-only clicks). Extracted verbatim.
   */
  private loadSavedSelections(qIndex: number, comp?: RehydrationTarget): any[] {
    let saved: any[] = [];
    try {
      const raw = sessionStorage.getItem(SK_SEL_Q + qIndex);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          saved = parsed;
        }
      }
    } catch {
      /* ignore */
    }
    if (saved.length === 0) {
      saved =
        this.selectedOptionService.getSelectedOptionsForQuestion(qIndex) ?? [];
    }
    if (saved.length === 0) {
      saved = this.selectionsFromEarnedVerdict(qIndex, comp);
    }
    return saved;
  }

  /**
   * The picks of a RESOLVED multi-answer question, read from the persisted earned verdict.
   *
   * After a page refresh the question loads with its selections cleared (the pre-load reset), so neither sel_Q* nor the selection
   * service has anything to restore, yet the earned-verdict snapshot (sessionStorage) still holds how the player's picks were judged.
   * Only a question the verdict resolved correct is rebuilt this way, with EVERY pick it judged: the correct ones and any wrong ones
   * (the server resolves on the superset rule, so a wrong extra does not stop it resolving). Each record carries its own judgment
   * (`correct`) and `_hasWrongPick` says whether the question is perfect (no wrong pick) or resolved-with-a-wrong-pick. No answer
   * key is consulted, and a partial, wrong-only or unresolved question is left exactly as before.
   */
  private selectionsFromEarnedVerdict(qIndex: number, comp?: RehydrationTarget): any[] {
    const state = verdictStateForDisplayIndex(
      this.quizService,
      qIndex,
      this.verdicts
    );
    // SINGLE-ANSWER: the one pick the verdict judged (right or wrong) is rebuilt too, so a refresh keeps what the player saw: the green
    // or red pick, its radio, and the feedback. A wrong pick leaves the question open (retry); it is flagged `_restoreSingleWrong`.
    // (A refresh also re-sends an EMPTY selection, whose `incomplete` reply keeps the pick the question was judged on, so a single-answer
    // wrong pick is found in either phase.)
    // TODO #76 follow-up: while that re-check is in flight the verdict is in the `checking` phase and still carries the pick it judged; the pick is kept restored
    // (not cleared and repainted when the reply lands, which turned the options red one after another instead of together).
    if (
      state &&
      (state.phase === 'resolved' ||
        state.phase === 'incomplete' ||
        state.phase === 'checking' ||
        state.phase === 'expired') &&
      !this.questionResolution.resolveQuestionState(qIndex, {
        includeSelections: false
      }).isMultiAnswer
    ) {
      return this.singleAnswerSelectionFromVerdict(qIndex, state, comp);
    }
    const resolved =
      !!state && state.phase === 'resolved' && state.isResolvedCorrect === true;
    const partial = !!state && state.phase === 'incomplete';
    // TODO #81: a multi-answer question that EXPIRED keeps the picks the player made (each with its own judgment); the reveal and lock come from the timer restore.
    const expiredMulti =
      !!state && state.phase === 'expired' && state.selectedVerdicts.size > 0;
    if (!state || (!resolved && !partial && !expiredMulti)) return [];
    // A partial question is rebuilt only when nothing else remembers it (a refresh): an ordinary revisit keeps its own path.
    if (
      partial &&
      this.selectedOptionService?.hasRevisitDisplay?.(qIndex) &&
      !this.revisitSnapshotIsThesePicks(qIndex, [
        ...state.selectedVerdicts.keys()
      ])
    )
      return [];
    // Multi-answer only: a single-answer question already restores from its persisted dot status, and its restored feedback is built
    // from the full selection record, which this rebuild does not claim to reproduce.
    if (
      !this.questionResolution.resolveQuestionState(qIndex, {
        includeSelections: false
      }).isMultiAnswer
    )
      return [];
    // Wrong picks first, so the LAST record (the one the restored feedback message is built from) is a correct pick.
    // Resolved: wrong picks first (the message is the win message either way). Partial: the player's own order, so the LAST pick is
    // the last click and decides the message.
    const picks = [...state.selectedVerdicts.entries()];
    if (!partial) picks.sort(([, a], [, b]) => Number(a) - Number(b));
    if (picks.length === 0) return [];
    const hasWrongPick = picks.some(([, correct]) => correct !== true);
    const bindings: any[] = comp?.optionBindings?.() ?? [];
    return picks.map(([text, pickCorrect]) => {
      const idx = bindings.findIndex(
        (b: any) => norm(b?.option?.text ?? '') === norm(text)
      );
      // The real option's own fields (id, text, order) so the restored feedback is built from a complete record; `correct` is the
      // server's judgment of THIS pick.
      return {
        ...(idx >= 0 ? bindings[idx].option : {}),
        text,
        selected: true,
        highlight: true,
        showIcon: true,
        correct: pickCorrect === true,
        questionIndex: qIndex,
        ...(idx >= 0 ? { displayIndex: idx } : {}),
        _fromEarnedVerdict: true,
        _hasWrongPick: hasWrongPick,
        _restorePartial: partial,
        _restoreExpired: expiredMulti
      };
    });
  }

  /**
   * Map saved selection records to binding positions (text-primary match, ID/
   * index fallback), keeping the sel:true entry when several records resolve to
   * the same position. Extracted verbatim.
   */
  private buildSavedByIndex(
    comp: RehydrationHost & FeedbackConfigHost,
    saved: any[],
    qIndex: number
  ): Map<number, any> {
    const savedByIndex = new Map<number, any>();
    for (const s of saved) {
      const sQIdx =
        (s as any).questionIndex ?? (s as any).qIdx ?? (s as any).questionIdx;
      if (sQIdx != null && Number(sQIdx) !== qIndex) continue;
      if (
        (s as any)?.selected === false &&
        !(s as any)?.showIcon &&
        !(s as any)?.highlight
      )
        continue;

      const sText = norm((s as any).text);
      const pos = this.resolveSavedBindingPosition(comp, s, sText);

      if (pos !== -1) {
        // Prefer the sel:true entry when multiple saved records resolve to the
        // same binding position (prev-click vs current-click with differing
        // displayIndex). Otherwise a prev-click (sel:false) found first wins.
        const existing = savedByIndex.get(pos);
        if (!existing) {
          savedByIndex.set(pos, s);
        } else if (
          (s as any)?.selected === true &&
          (existing as any)?.selected !== true
        ) {
          savedByIndex.set(pos, s);
        }
      }
    }
    return savedByIndex;
  }

  /**
   * Resolve a saved selection to a binding index: text match first (immune to
   * shuffled-ID/position drift), then real-ID, then displayIndex when the entry
   * has no text (legacy data). Extracted verbatim.
   */
  private resolveSavedBindingPosition(
    comp: RehydrationHost & FeedbackConfigHost,
    s: any,
    sText: string
  ): number {
    let pos = -1;
    if (sText && comp.optionBindings()?.length) {
      pos = comp.optionBindings().findIndex((b: OptionBindings) => {
        const bText = norm(b?.option?.text);
        return bText && bText === sText;
      });
    }

    if (pos === -1 && !sText) {
      const sId = (s as any).optionId;
      const sIdIsReal = sId != null && sId !== -1 && String(sId) !== '-1';
      if (sIdIsReal && comp.optionBindings()?.length) {
        pos = comp.optionBindings().findIndex((b: OptionBindings) => {
          const bId = b?.option?.optionId;
          const bIdIsReal = bId != null && bId !== -1 && String(bId) !== '-1';
          return bIdIsReal && String(sId) === String(bId);
        });
      }
      if (pos === -1) {
        const sIdx =
          (s as any).displayIndex ?? (s as any).index ?? (s as any).idx;
        if (sIdx != null && Number.isFinite(Number(sIdx))) {
          pos = Number(sIdx);
        }
      }
    }
    return pos;
  }

  /**
   * Restore optionsToDisplay visuals for a revisit: perfect -> highlight the
   * correct picks (others blank); imperfect -> clear every mark. Extracted verbatim.
   */
  /**
   * Restore a RESOLVED question that holds a wrong pick, from the earned verdict: every pick selected and checked (each marked with
   * its own judgment, which the option painter reads), every option locked. Not the perfect restore (that one greys a wrong pick out).
   */
  private restoreResolvedWithWrongPicks(
    comp: RehydrationHost & FeedbackConfigHost,
    savedByIndex: Map<number, any>,
    partial = false
  ): void {
    const mark = (opt: any, match: any): void => {
      if (!opt) return;
      const picked = !!match;
      opt.selected = picked;
      opt.highlight = picked;
      opt.showIcon = picked;
      (opt as any)._restoredFromVerdict = picked
        ? match.correct === true
          ? 'correct'
          : 'incorrect'
        : partial
          ? 'open'
          : 'unselected';
    };
    for (const [idx, opt] of (comp.optionsToDisplay ?? []).entries()) {
      mark(opt, savedByIndex.get(idx));
    }
    for (const [idx, b] of (comp.optionBindings() ?? []).entries()) {
      const match = savedByIndex.get(idx);
      if (!b.option) continue;
      mark(b.option, match);
      b.isSelected = !!match;
      (b.option as any).active = !!match;
      if (match) b.isCorrect = match.correct === true;
      b.showFeedback = true;
      // Resolved: nothing can be changed. Partial: the picks stay locked (as they were) and the rest stay open for the remaining answers.
      b.disabled = partial ? !!match : true;
    }
  }

  /**
   * After a partial question is restored, ask the EXISTING selection-message logic for its message, exactly as a click does: the
   * refresh had pushed the fresh-question prompt ("Please click an option to continue.") and nothing recomputed it once the picks
   * were back, so the player saw the prompt instead of "Select N more correct answers to continue...".
   */
  private refreshSelectionMessage(comp: RehydrationHost & FeedbackConfigHost, qIndex: number): void {
    try {
      const options = (comp.optionsToDisplay ?? []) as Option[];
      if (!options.length) return;
      this.selectionMessageService.setOptionsSnapshot(options);
      this.selectionMessageService.emitFromClick({
        index: qIndex,
        totalQuestions: this.quizService.totalQuestions(),
        questionType: comp.currentQuestion?.()?.type,
        options,
        canonicalOptions: options
      });
    } catch {
      /* the message is cosmetic; never break the restore */
    }
  }

  private markExpiredPicks(comp: RehydrationHost & FeedbackConfigHost, savedByIndex: Map<number, any>): void {
    for (const idx of savedByIndex.keys()) {
      const display = comp.optionsToDisplay?.[idx];
      if (display) {
        display.selected = true;
        display.highlight = true;
        display.showIcon = true;
      }
      const b = comp.optionBindings()?.[idx];
      if (!b?.option) continue;
      b.option.selected = true;
      b.option.highlight = true;
      b.option.showIcon = true;
      b.isSelected = true;
    }
  }

  /** The single pick of a resolved single-answer verdict, as a selection record (see selectionsFromEarnedVerdict). */
  private singleAnswerSelectionFromVerdict(
    qIndex: number,
    state: QuestionVerdictState,
    comp?: RehydrationTarget
  ): any[] {
    const picks = [...state.selectedVerdicts.entries()];
    if (picks.length !== 1) return [];
    const [text, pickCorrect] = picks[0];
    // A single-answer question is never partially answered: an `incomplete` verdict can only hold the wrong pick it was judged on.
    if (state.phase === 'incomplete' && pickCorrect !== false) return [];
    const expired = state.phase === 'expired';
    const bindings: any[] = comp?.optionBindings?.() ?? [];
    const idx = bindings.findIndex(
      (b: any) => norm(b?.option?.text ?? '') === norm(text)
    );
    if (comp && idx < 0) return []; // the options are not built yet: nothing to attach the pick to
    const correct = pickCorrect === true && state.isResolvedCorrect === true;
    return [
      {
        ...(idx >= 0 ? bindings[idx].option : {}),
        text,
        selected: true,
        highlight: true,
        showIcon: true,
        correct,
        questionIndex: qIndex,
        ...(idx >= 0 ? { displayIndex: idx } : {}),
        _fromEarnedVerdict: true,
        _hasWrongPick: !correct,
        // TODO #81: an EXPIRED question keeps its own pick, but stays locked and revealed (the timer-expired painting): it is not the open retry of a live wrong pick.
        _restoreExpired: expired,
        _restoreSingleWrong: !correct && !expired
      }
    ];
  }

  /** Is the revisit snapshot exactly the picks this verdict judged (the snapshot a restore seeded), rather than a revisit's own record? */
  private revisitSnapshotIsThesePicks(
    qIndex: number,
    verdictTexts: string[]
  ): boolean {
    const snap = this.selectedOptionService.getRevisitDisplayTexts?.(qIndex);
    if (!snap) return false;
    const picks = new Set(verdictTexts.map((t) => norm(t)));
    return snap.size === picks.size && [...snap].every((t) => picks.has(t));
  }

  private restoreOptionsToDisplay(
    comp: RehydrationHost & FeedbackConfigHost,
    savedByIndex: Map<number, any>,
    wasPerfect: boolean,
    authorizedCorrect: ReadonlySet<string> | null
  ): void {
    if (!comp.optionsToDisplay?.length) return;
    for (const [idx, opt] of comp.optionsToDisplay.entries()) {
      const match = savedByIndex.get(idx);
      if (!opt) continue;

      if (!wasPerfect) {
        opt.selected = false;
        opt.highlight = false;
        opt.showIcon = false;
        continue;
      }

      const isCorrect = this.wasCorrectOnPerfectRevisit(
        opt,
        match,
        authorizedCorrect
      );
      if (isCorrect) {
        const isSelected = !!match?.selected;
        const isPreviouslyClicked = !isSelected && !!match?.showIcon;
        opt.selected = isSelected || isPreviouslyClicked;
        opt.highlight = isSelected || isPreviouslyClicked;
        opt.showIcon = isSelected || isPreviouslyClicked;
      } else {
        opt.selected = false;
        opt.highlight = false;
        opt.showIcon = false;
      }
    }
  }

  /**
   * Unlock all options for a question on partial/unanswered revisit so the user
   * can complete the remaining correct picks. Extracted verbatim.
   */
  private unlockQuestionOptions(qIndex: number): void {
    try {
      this.lockState.unlockAllOptionsForQuestion?.(qIndex);
      this.lockState.unlockQuestion?.(qIndex);
    } catch {
      /* ignore */
    }
  }

  /**
   * Restore optionBindings for a revisit: imperfect -> reset to interactive;
   * perfect -> highlight correct picks, grey the rest, and lock. Extracted verbatim.
   */
  private restoreOptionBindings(
    comp: RehydrationHost & FeedbackConfigHost,
    savedByIndex: Map<number, any>,
    wasPerfect: boolean,
    authorizedCorrect: ReadonlySet<string> | null
  ): void {
    if (!comp.optionBindings()?.length) return;
    for (const [idx, b] of comp.optionBindings().entries()) {
      const match = savedByIndex.get(idx);
      if (b.option) {
        if (!wasPerfect) {
          this.resetBindingToInteractive(comp, b, idx);
        } else {
          this.applyResolvedBindingState(b, match, authorizedCorrect);
        }
      }
      b.showFeedback = true;
    }
  }

  /**
   * Imperfect-revisit binding reset: clear selection flags + stale cssClasses,
   * restore interactivity, recompute disabled. Extracted verbatim.
   */
  private resetBindingToInteractive(
    comp: RehydrationHost & FeedbackConfigHost,
    b: OptionBindings,
    idx: number
  ): void {
    b.isSelected = false;
    b.option.selected = false;
    b.option.highlight = false;
    b.option.showIcon = false;
    // Clear stale cssClasses (e.g. `disabled-option:true` from a prior partial
    // state) so visuals match the cleared state.
    if (b.cssClasses) {
      b.cssClasses['selected'] = false;
      b.cssClasses['selected-option'] = false;
      b.cssClasses['correct-option'] = false;
      b.cssClasses['incorrect-option'] = false;
      b.cssClasses['highlighted'] = false;
      b.cssClasses['disabled-option'] = false;
      b.cssClasses['locked-option'] = false;
    }
    (b.option as any).active = true;
    b.disabled = comp.computeDisabledState(b.option, idx);
  }

  /**
   * Perfect-revisit binding state: highlight correct picks (active), grey the
   * incorrect (inactive), and lock the option. Extracted verbatim.
   */
  /**
   * Was this option one of the correct ones, on a question already answered
   * perfectly — without asking the answer key?
   *
   * Two authorized sources, in order:
   *
   *  1. The verdict's correct set. A perfect revisit is terminal, so the reveal
   *     is legitimately available (see authorizedCorrectTexts, which returns
   *     null anywhere else).
   *  2. The user's own remembered picks. "Perfect" means every correct option
   *     was selected and nothing else was, so on this path chosen IS correct.
   *     That makes the fallback exact rather than approximate, and it needs no
   *     verdict at all — which matters on a revisit in a fresh session, where
   *     nothing has been checked yet.
   *
   * Neither consults `option.correct`, so a wrong or absent flag in the bank
   * cannot change what the restored question looks like.
   */
  private wasCorrectOnPerfectRevisit(
    option: any,
    match: any,
    authorizedCorrect: ReadonlySet<string> | null
  ): boolean {
    if (authorizedCorrect)
      return authorizedCorrect.has(norm(option?.text ?? ''));
    return !!match?.selected || !!match?.showIcon;
  }

  private applyResolvedBindingState(
    b: OptionBindings,
    match: any,
    authorizedCorrect: ReadonlySet<string> | null
  ): void {
    const isCorrect = this.wasCorrectOnPerfectRevisit(
      b.option,
      match,
      authorizedCorrect
    );
    if (isCorrect) {
      const isSelected = !!match?.selected;
      const isPreviouslyClicked = !isSelected && !!match?.showIcon;
      b.isSelected = isSelected || isPreviouslyClicked;
      b.option.selected = isSelected || isPreviouslyClicked;
      b.option.highlight = isSelected || isPreviouslyClicked;
      b.option.showIcon = isSelected || isPreviouslyClicked;
      (b.option as any).active = true;
    } else {
      b.isSelected = false;
      b.option.selected = false;
      b.option.highlight = false;
      b.option.showIcon = false;
      (b.option as any).active = false;
    }
    // Lock on revisit so the user can't re-answer; also drives the grey look.
    b.disabled = true;
  }

  /** The two services the inline-feedback function takes. */
  private get feedbackCtx(): InlineFeedbackServices {
    return { clickHandler: this.clickHandler, feedbackService: this.feedbackService };
  }

}
