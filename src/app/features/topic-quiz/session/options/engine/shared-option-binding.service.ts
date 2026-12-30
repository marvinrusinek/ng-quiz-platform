import { Service, inject } from '@angular/core';
import type { BindingHost } from './binding/binding-host';
import type { BindingServices } from './binding/binding-services';
import { buildSharedOptionConfig } from './binding/shared-option-config';
import {
  getInlineFeedbackConfig
} from './binding/inline-feedback-config';
import { QuizAnswerEvaluationService } from '@features/topic-quiz/session/data/quiz-answer-evaluation.service';

import { FeedbackProps, Option, SelectedOption, SharedOptionConfig } from '@shared/models';
import { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';


import { ExplanationTextService } from '@features/topic-quiz/session/services/explanation/explanation-text.service';
import { FeedbackService } from '@features/topic-quiz/session/services/feedback/feedback.service';
import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { OptionBindingFactoryService } from './option-binding-factory.service';
import { OptionClickHandlerService } from './option-click-handler.service';
import { OptionService } from '@features/topic-quiz/session/options/view/option.service';
import { QuestionResolutionService } from './question-resolution.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import { BindingRehydrationService } from './binding/binding-rehydration.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';


import { resolveIsMultiAnswer } from '@shared/utils/question-type-authority';
import { isOptionCorrect } from '@shared/utils/is-option-correct';
import { norm } from '@shared/utils/text-norm';
import { OptionLockStateService } from '@features/topic-quiz/session/state/option-lock-state.service';

@Service()
export class SharedOptionBindingService {
  // ── injects ─────────────────────────────────────────────────────
  private readonly rehydration = inject(BindingRehydrationService);
  private clickHandler = inject(OptionClickHandlerService);
  private readonly answerEvaluation = inject(QuizAnswerEvaluationService);
  private explanationTextService = inject(ExplanationTextService);
  private feedbackService = inject(FeedbackService);
  private optionBindingFactory = inject(OptionBindingFactoryService);
  private optionService = inject(OptionService);
  private questionResolution = inject(QuestionResolutionService);
  private quizService = inject(QuizService);
  private selectedOptionService = inject(SelectedOptionService);
  private readonly lockState = inject(OptionLockStateService);
  private selectionMessageService = inject(SelectionMessageService);
  private verdicts = inject(QuestionVerdictService);

  // ── public methods ──────────────────────────────────────────────

  synchronizeOptionBindings(comp: BindingHost): void {
    if (
      !Array.isArray(comp.optionsToDisplay) ||
      comp.optionsToDisplay.length === 0
    ) {
      const hasSelection = comp
        .optionBindings()
        ?.some((opt: OptionBindings) => opt.isSelected);
      if (!hasSelection && !comp.freezeOptionBindings())
        comp.optionBindings.set([]);
      return;
    }

    if (comp.freezeOptionBindings() || comp.hasUserClicked()) return;

    const bindings = comp.optionsToDisplay.map(
      (option: Option, idx: number) => {
        // Unknown until a verdict authorizes it — see OptionBindings.isCorrect.
        const isCorrect = null;
        return {
          option: {
            ...option,
            // Force visual flags OFF for the initial pass. The real
            // visual state is applied by rehydrateUiFromState AFTER
            // authoritative selections are resolved. Using stale
            // option.selected here causes a brief flash of incorrect
            // highlights on refresh.
            highlight: false,
            showIcon: false
          },
          index: idx,
          isSelected: false,
          isCorrect,
          showFeedback: false,
          feedback: option.feedback ?? 'No feedback available',
          showFeedbackForOption: { [idx]: false },
          highlightCorrectAfterIncorrect: false,
          highlightIncorrect: false,
          highlightCorrect: false,
          disabled: comp.computeDisabledState(option, idx),
          type: comp.resolveInteractionType(),
          aqpHighlightOption: false,
          appHighlightInputType: (comp.type === 'multiple'
            ? 'checkbox'
            : 'radio') as 'checkbox' | 'radio',
          allOptions: [...comp.optionsToDisplay],
          appHighlightReset: false,
          ariaLabel: `Option ${idx + 1}`,
          appResetBackground: false,
          optionsToDisplay: [...comp.optionsToDisplay],
          checked: false,
          change: () => {},
          active: true
        };
      }
    );

    queueMicrotask(() => {
      // If processOptionBindings already built correct bindings (with
      // rehydrated state), skip this overwrite - the microtask would
      // replace them with stale option.selected data, causing a flash
      // of incorrect highlights before the next CD cycle corrects them.
      if (
        comp.optionBindingsInitialized() &&
        comp.optionBindings()?.length > 0
      ) {
        comp.showOptions.set(true);
        comp.renderReady.set(true);
        comp.cdRef.markForCheck();
        return;
      }
      comp.optionBindings.set(bindings);
      comp.showOptions.set(true);
      comp.renderReady.set(true);
      comp.cdRef.detectChanges();
    });
  }

  setOptionBindingsIfChanged(comp: BindingHost, newOptions: Option[]): void {
    if (!newOptions?.length) return;

    const incomingIds = newOptions.map((o: Option) => o.optionId).join(',');
    const existingIds = comp
      .optionBindings()
      ?.map((b: OptionBindings) => b.option.optionId)
      .join(',');

    if (incomingIds !== existingIds || !comp.optionBindings()?.length) {
      // On refresh (no user click), force isSelected=false so the checkbox
      // [checked] binding doesn't flash. rehydrateUiFromState will set the
      // authoritative selection state from saved data afterward.
      const trustOptionSelected = !!comp.hasUserClicked();
      comp.optionBindings.set(
        newOptions.map((option: Option, idx: number) => ({
          option: { ...option, highlight: false, showIcon: false },
          index: idx,
          isSelected: trustOptionSelected && !!option.selected,
          isCorrect: null,
          showFeedback: false,
          feedback: option.feedback ?? 'No feedback available',
          showFeedbackForOption: false,
          highlightCorrectAfterIncorrect: false,
          highlightIncorrect: false,
          highlightCorrect: false,
          disabled: comp.computeDisabledState(option, idx),
          type: comp.resolveInteractionType(),
          aqpHighlightOption: false,
          appHighlightInputType: '',
          allOptions: comp.optionsToDisplay ?? []
        })) as unknown as OptionBindings[]
      );
    } else {
      let idx = 0;
      const trustSel = !!comp.hasUserClicked();
      for (const binding of comp.optionBindings() ?? []) {
        const updated = newOptions[idx];
        if (updated) {
          binding.option = { ...updated, highlight: false, showIcon: false };
          binding.isSelected = trustSel && !!updated.selected;
          // Deliberately NOT re-derived from `updated.correct`. Refreshing the
          // option must not overwrite an authorized verdict with a local flag,
          // nor invent one where none exists.
        }
        idx++;
      }
    }

    comp.optionsReady = true;
    comp.showOptions.set(true);

    // Re-apply persisted refresh state. initializeFromConfig calls this
    // method AFTER generateOptionBindings already rehydrated, so the
    // bindings just created above have highlight:false/showIcon:false.
    // Without this re-rehydrate, previously-clicked wrong options lose
    // their red highlight + X icon on refresh.
    this.rehydrateUiFromState(comp, 'setOptionBindingsIfChanged');

    if (this.explanationTextService.latestExplanation) {
      const currentIdx = comp.resolveDisplayIndex(comp.currentQuestionIndex);
      if (this.explanationTextService.latestExplanationIndex === currentIdx) {
        // Only re-emit explanation for single-answer questions. For multi-
        // answer, FET must wait until ALL correct answers are selected -
        // emitting here on every binding update causes premature FET display
        // after a partial correct click.
        //
        // S5b: DECLARED TYPE ONLY. `questions` is a GETTER that returns
        // shuffledQuestions while shuffle is active, so indexing it with this
        // display index is identity-safe. The correct-option count this used
        // to fall back to (`authQ?.options` never carries `.correct` from the
        // API) is gone; `resolveIsMultiAnswer` still defaults to `false` when
        // a type is somehow undeclared, same as the count-based fallback did.
        const authQ =
          this.quizService.questions?.[currentIdx] ?? comp.currentQuestion();
        const isMulti = comp.isMultiMode || resolveIsMultiAnswer(authQ, false);
        if (!isMulti) {
          comp.deferHighlightUpdate(() => comp.emitExplanation(currentIdx));
        }
      }
    }
  }

  generateOptionBindings(comp: BindingHost): void {
    if (comp.hasUserClicked() && comp.optionBindings()?.length > 0) return;

    const currentIndex = comp.getActiveQuestionIndex() ?? 0;

    this.applyBindingShuffleGuard(comp, currentIndex);
    this.buildOptionsToDisplay(comp, currentIndex);
    this.createAndSetBindings(comp);

    // S6k: stamp which question these bindings actually belong to, so
    // syncUiSelectedTexts() (shared-option.component.ts) can tell freshly-
    // rebuilt Q(N) bindings apart from a not-yet-rebuilt leftover from Q(N-1)
    // and skip publishing the latter to SelectedOptionService.
    comp.optionBindingsQuestionIndex?.set?.(currentIndex);

    this.rehydrateUiFromState(comp, 'generateOptionBindings');

    this.applyRevisitOverride(comp);
    this.finalizeBindings(comp);
  }

  // SHUFFLE GUARD: when shuffle is active, ensure we use options from
  // the authoritative shuffledQuestions array for this display index.
  private applyBindingShuffleGuard(comp: BindingHost, currentIndex: number): void {
    if (
      this.quizService.isShuffleEnabled() &&
      this.quizService.shuffledQuestions?.length > 0
    ) {
      const correctQ = this.quizService.shuffledQuestions[currentIndex];
      if (correctQ?.options?.length > 0) {
        const correctTexts = new Set(
          correctQ.options.map((o: Option) => norm(o?.text))
        );
        const currentTexts = new Set(
          (comp.optionsToDisplay ?? []).map((o: Option) => norm(o?.text))
        );
        const match =
          correctTexts.size === currentTexts.size &&
          [...correctTexts].every((t: string) => currentTexts.has(t));
        if (!match && comp.optionsToDisplay?.length > 0) {
          comp.optionsToDisplay = correctQ.options.map((o: Option) => ({
            ...o
          }));
        }
      }
    }
  }

  private buildOptionsToDisplay(comp: BindingHost, currentIndex: number): void {
    const localOpts = Array.isArray(comp.optionsToDisplay)
      ? comp.optionsToDisplay.map((o: Option) => structuredClone(o))
      : [];

    const correctTexts = new Set<string>();
    const correctIds = new Set<number>();
    const cqForAnswers = comp.currentQuestion();
    if (cqForAnswers && Array.isArray(cqForAnswers.answer)) {
      for (const a of cqForAnswers.answer) {
        if (!a) continue;
        if (a.text) correctTexts.add(norm(a.text));
        const id = Number(a.optionId);
        if (!isNaN(id)) correctIds.add(id);
      }
    }

    comp.optionsToDisplay = localOpts.map((opt: Option, i: number) => {
      const oIdNum = Number(opt.optionId);
      const oId = !isNaN(oIdNum) ? oIdNum : (currentIndex + 1) * 100 + (i + 1);
      const oText = norm(opt.text);

      const isCorrect =
        isOptionCorrect(opt) ||
        (!isNaN(oIdNum) && correctIds.has(oIdNum)) ||
        !!(oText && correctTexts.has(oText));

      return {
        ...opt,
        optionId: oId,
        correct: isCorrect,
        highlight: false,
        showIcon: false,
        active: opt.active ?? true,
        disabled: comp.computeDisabledState(opt, i)
      };
    });
  }

  private createAndSetBindings(comp: BindingHost): void {
    comp.optionBindings.set(
      this.optionBindingFactory.createBindings({
        optionsToDisplay: comp.optionsToDisplay,
        type: comp.resolveInteractionType(),
        showFeedback: comp.showFeedback(),
        showFeedbackForOption: {},
        highlightCorrectAfterIncorrect: comp.highlightCorrectAfterIncorrect(),
        shouldResetBackground: comp.shouldResetBackground(),
        ariaLabelPrefix: 'Option',
        onChange: (opt: Option, idx: number) =>
          comp.handleOptionClick(opt, idx),
        isSelected: () => false,
        isDisabled: (opt: Option, idx: number) =>
          comp.computeDisabledState(opt, idx)
      })
    );
  }

  // Previous-revisit visual override. After all the standard binding paths
  // have run, force the Previous-revisit semantics:
  //   * Question was answered correctly (clickConfirmedDotStatus === 'correct'):
  //       correct options stay highlighted; incorrect options are greyed out.
  //   * Question was answered incorrectly: clear all marks.
  // This runs unconditionally (no hasUserClicked guard) so it survives the
  // standard rehydrate path's early-returns.
  private applyRevisitOverride(comp: BindingHost): void {
    try {
      const qIdx =
        comp.resolveCurrentQuestionIndex?.() ??
        comp.questionIndex?.() ??
        comp.currentQuestionIndex ??
        0;
      const isCorrectOpt = (o: any): boolean => isOptionCorrect(o);
      const current = comp.optionBindings?.();

      const _res = this.questionResolution.resolveQuestionState(qIdx, {
        includeSelections: false
      });
      const dotStatus = _res.dot;

      // Decide override mode:
      //   'correct' -> paint correct opts green, others grey
      //   'wrong'   -> clear all marks
      //   ''        -> leave bindings alone (mid-interaction, e.g. partial multi-answer)
      let overrideMode: '' | 'correct' | 'wrong' = '';
      // GUARD: only apply revisit-override when the user has actually clicked
      // this question in the CURRENT session. Without this, stale sessionStorage
      // entries (dot/multiPerfect) from a previous shuffle order pre-paint
      // a fresh-visit question - the option appears already highlighted, so
      // clicking it is a visual no-op and the click never reaches interaction.
      const _hasClickedThis =
        !!comp.quizStateService?.hasClickedInSession?.(qIdx);
      if (_hasClickedThis) {
        if (_res.fullyResolvedCorrect) overrideMode = 'correct';
        else if (dotStatus === 'wrong') overrideMode = 'wrong';
      }
      // Partial multi-answer (isCanonMulti && dot=correct && !multiPerfect): no override

      if (Array.isArray(current) && current.length > 0 && overrideMode !== '') {
        // Build a NEW array of NEW binding refs with NEW option refs so that
        // OnPush option-items re-render with the corrected visuals. Mutating
        // in place leaves Angular blind to the change.
        const refreshed = current.map((b: OptionBindings) => {
          if (!b) return b;
          const isCorrect = isCorrectOpt(b.option);
          const correctRevisit = overrideMode === 'correct';
          const showHighlight = correctRevisit && isCorrect;
          const greyOut = correctRevisit && !isCorrect;

          const newOption = {
            ...(b.option ?? {}),
            selected: showHighlight,
            highlight: showHighlight,
            showIcon: showHighlight,
            active: !greyOut,
            // Stamp so option-item.shouldHighlightOption picks the green branch
            ...(showHighlight
              ? { _autoRevealedCorrect: true }
              : { _autoRevealedCorrect: false })
          };

          // Mirror correct-class into cssClasses so getOptionClasses sees it
          // even if downstream code wipes option.highlight afterwards.
          const newCss = { ...(b.cssClasses ?? {}) };
          newCss['correct-option'] = !!showHighlight;
          newCss['incorrect-option'] = false;

          return {
            ...b,
            option: newOption,
            isSelected: showHighlight,
            disabled: greyOut,
            highlightCorrect: showHighlight,
            highlightIncorrect: false,
            cssClasses: newCss
          };
        });
        comp.optionBindings.set(refreshed);
        try {
          comp.cdRef?.markForCheck?.();
        } catch {
          /* ignore */
        }
      }
    } catch (err: unknown) {
      console.error('generateOptionBindings revisit-override failed:', err);
    }
  }

  private finalizeBindings(comp: BindingHost): void {
    const hasFreshFeedback = Object.keys(comp.feedbackConfigs).length > 0;
    if (!hasFreshFeedback) comp.rebuildShowFeedbackMapFromBindings();

    comp.showOptions.set(true);
    comp.optionsReady = true;
    comp.renderReady.set(true);

    comp.markRenderReady('Bindings refreshed');
    comp.cdRef.markForCheck();
  }

  processOptionBindings(comp: BindingHost): void {
    const pIdx =
      comp.currentQuestionIndex ??
      this.quizService.getCurrentQuestionIndex() ??
      0;
    this.applyProcessShuffleGuard(comp, pIdx);

    const options = comp.optionsToDisplay ?? [];

    if (!options.length) {
      comp.optionBindingsInitialized.set(false);
      return;
    }
    if (comp.freezeOptionBindings()) return;
    const cqForFeedback = comp.currentQuestion();
    if (!cqForFeedback) return;

    const currentIdx =
      comp.currentQuestionIndex ?? this.quizService.getCurrentQuestionIndex();

    const ctx = this.buildSelectionContext(comp, currentIdx, cqForFeedback);
    this.buildProcessedBindings(comp, options, ctx);
    this.finalizeProcessedBindings(comp);
  }

  // SHUFFLE GUARD: same as generateOptionBindings
  private applyProcessShuffleGuard(comp: BindingHost, pIdx: number): void {
    if (
      this.quizService.isShuffleEnabled() &&
      this.quizService.shuffledQuestions?.length > 0
    ) {
      const correctQ = this.quizService.shuffledQuestions[pIdx];
      if (correctQ?.options?.length > 0 && comp.optionsToDisplay?.length > 0) {
        const correctTexts = new Set(
          correctQ.options.map((o: Option) => norm(o?.text))
        );
        const currentTexts = new Set(
          comp.optionsToDisplay.map((o: Option) => norm(o?.text))
        );
        const match =
          correctTexts.size === currentTexts.size &&
          [...correctTexts].every((t: string) => currentTexts.has(t));
        if (!match) {
          comp.optionsToDisplay = correctQ.options.map((o: Option) => ({
            ...o
          }));
        }
      }
    }
  }

  // Resolve the saved-selection context (filtered to this question) and the
  // feedback sentence used to stamp every binding.
  private buildSelectionContext(
    comp: BindingHost,
    currentIdx: number,
    cqForFeedback: any
  ): {
    savedSelections: any[];
    savedIds: Set<number | string>;
    savedByDisplayIdx: Set<number>;
    feedbackSentence: string;
  } {
    const rawSavedSelections =
      this.selectedOptionService.getSelectedOptionsForQuestion(currentIdx) ||
      [];
    // Strict question-context filter: drop any selection whose stored
    // questionIndex doesn't match currentIdx, so a previous question's
    // selections can never stamp highlights onto a new question's options.
    const savedSelections = rawSavedSelections.filter((s: any) => {
      const sQIdx = s?.questionIndex ?? s?.qIdx ?? s?.questionIdx;
      return sQIdx == null || Number(sQIdx) === Number(currentIdx);
    });
    const savedIds = this.toIdSet(savedSelections);

    const feedbackSentence =
      this.feedbackService.buildFeedbackMessage(
        cqForFeedback,
        savedSelections,
        false,
        false,
        currentIdx,
        comp.optionsToDisplay
      ) || '';

    // Build a position-based set from saved selections so the id-based
    // savedIds fallback (effectiveId = idx) cannot false-positive when a
    // display index collides with another option's optionId.
    const savedByDisplayIdx = new Set<number>();
    for (const s of savedSelections) {
      const sIdx =
        (s as any).displayIndex ?? (s as any).index ?? (s as any).idx;
      if (sIdx != null && Number.isFinite(Number(sIdx))) {
        savedByDisplayIdx.add(Number(sIdx));
      }
    }

    return { savedSelections, savedIds, savedByDisplayIdx, feedbackSentence };
  }

  private buildProcessedBindings(
    comp: BindingHost,
    options: Option[],
    ctx: {
      savedIds: Set<number | string>;
      savedByDisplayIdx: Set<number>;
      feedbackSentence: string;
    }
  ): void {
    const getBindings = comp.getOptionBindings.bind(comp);
    const highlightSet = comp.highlightedOptionIds;
    const { savedIds, savedByDisplayIdx, feedbackSentence } = ctx;

    comp.optionBindings.set(
      options.map((opt: Option, idx: number) => {
        const oIdNum = Number(opt.optionId);
        const effectiveId = !isNaN(oIdNum) && oIdNum > -1 ? oIdNum : idx;

        if (opt.optionId == null) opt.optionId = effectiveId;

        opt.feedback = feedbackSentence;

        // Match saved selections: for options with a real optionId, the ID
        // alone is sufficient (real IDs are unique). For options whose
        // effectiveId is a fallback (= their array index), also require a
        // display-index match to prevent false positives when the fallback
        // index collides with another option's real optionId.
        const idMatch =
          savedIds.has(effectiveId) || savedIds.has(String(effectiveId));
        const hasRealId = !isNaN(oIdNum) && oIdNum > -1;
        const posMatch = savedByDisplayIdx.has(idx);
        const isSelected = hasRealId ? idMatch : idMatch && posMatch;

        // Only trust highlightSet and savedIds during LIVE interaction
        // (hasUserClicked). On refresh, savedIds may contain stale entries
        // from accumulated selection history, and highlightSet may have
        // IDs from a previous CD cycle - both cause ghost highlights for
        // options the user never selected. rehydrateUiFromState (called
        // immediately after this loop) handles refresh highlighting
        // authoritatively with its own clean-slate + match logic.
        const useHighlightSet =
          comp.hasUserClicked() && highlightSet.has(effectiveId);
        const useSelected = comp.hasUserClicked() ? isSelected : false;
        opt.highlight = useSelected || useHighlightSet;

        // Pass the GUARDED selection state to getBindings so that on refresh
        // (hasUserClicked=false) no binding gets isSelected=true from stale
        // savedIds. This prevents _wasSelected from latching in
        // shouldHighlightOption() before rehydrateUiFromState can run its
        // clean-slate reset.
        // IMPORTANT: only use useSelected, NOT useHighlightSet - highlightSet
        // can contain IDs for options never clicked (e.g. both correct answers
        // in multi-answer), causing ghost isSelected=true on bindings.
        return getBindings(opt, idx, useSelected);
      })
    );
  }

  private finalizeProcessedBindings(comp: BindingHost): void {
    comp.rebuildShowFeedbackMapFromBindings();
    comp.updateSelections(-1);

    // Re-apply persisted refresh state AFTER the id-based rebuild above.
    // `processOptionBindings` only knows how to light options whose
    // `optionId` appears in `savedIds`. That misses position-encoded
    // matches (displayIndex/text) needed on refresh, AND it does not
    // populate `disabledOptionsPerQuestion` for never-clicked wrongs.
    // Calling rehydrate after the rebuild guarantees the canonical
    // refresh state is the last write before detectChanges.
    this.rehydrateUiFromState(comp, 'processOptionBindings');

    comp.optionsReady = true;
    comp.renderReady.set(true);
    comp.viewReady.set(true);
    comp.cdRef.detectChanges();
  }

  buildSharedOptionConfig(
    comp: BindingHost,
    b: OptionBindings,
    i: number
  ): SharedOptionConfig {
    return buildSharedOptionConfig(this.ctx, comp, b, i);
  }

  getOptionBindings(
    comp: BindingHost,
    option: Option,
    idx: number,
    isSelected: boolean = false
  ): OptionBindings {
    const selected = isSelected;

    return {
      option: {
        ...structuredClone(option),
        feedback: option.feedback ?? 'No feedback available'
      },
      index: idx,
      feedback: option.feedback ?? 'No feedback available',
      // UNKNOWN at construction, like every other binding constructor — see
      // OptionBindings.isCorrect. This one was missed in the first pass: the
      // others assign `binding.isCorrect =`, so a grep for that form skipped
      // this object literal.
      isCorrect: null,
      showFeedback: comp.showFeedback(),
      showFeedbackForOption: comp.showFeedbackForOption,
      highlightCorrectAfterIncorrect: comp.highlightCorrectAfterIncorrect(),
      // Visual state, not correctness. Nothing is highlighted until a verdict
      // authorizes it.
      highlightIncorrect: false,
      highlightCorrect: false,
      allOptions: comp.optionsToDisplay,
      type: comp.resolveInteractionType(),
      aqpHighlightOption: false,
      // Radio vs checkbox follows the question's resolved TYPE — the same value
      // assigned to `type` above. It used to be inferred by counting correct
      // options, which made a rendering decision depend on the answer key and
      // would turn every question into a radio group once options arrive
      // without correctness.
      appHighlightInputType:
        comp.resolveInteractionType() === 'multiple' ? 'checkbox' : 'radio',
      appHighlightReset: comp.shouldResetBackground(),
      appResetBackground: comp.shouldResetBackground(),
      optionsToDisplay: comp.optionsToDisplay,
      isSelected: selected,
      active: option.active ?? true,
      change: () => comp.handleOptionClick(option as SelectedOption, idx),
      disabled: comp.computeDisabledState(option, idx),
      ariaLabel: 'Option ' + (idx + 1),
      checked: selected
    };
  }

  getInlineFeedbackConfig(
    comp: BindingHost,
    b: OptionBindings,
    i: number
  ): FeedbackProps | null {
    return getInlineFeedbackConfig(this.ctx, comp, b, i);
  }

  syncSelectedFlags(comp: BindingHost): void {
    // Collision guard: when a binding has no real optionId, the fallback (array
    // index) can collide with another binding's real optionId (e.g. binding[0]
    // has optionId=1, binding[1] has no id so falls back to index 1 -> collision).
    const realIdOwner = new Map<number, number>();
    for (let i = 0; i < (comp.optionBindings()?.length ?? 0); i++) {
      const id = comp.optionBindings()[i].option.optionId;
      if (id != null && id !== -1) realIdOwner.set(Number(id), i);
    }

    for (let i = 0; i < (comp.optionBindings()?.length ?? 0); i++) {
      const b = comp.optionBindings()[i];
      const id = b.option.optionId;
      const numericId = id != null && id !== -1 ? Number(id) : i;
      const hasRealId = id != null && id !== -1;
      const isCollision =
        !hasRealId &&
        realIdOwner.has(numericId) &&
        realIdOwner.get(numericId) !== i;

      let chosen = false;
      if (!isCollision) {
        chosen =
          Number.isFinite(numericId) && comp.selectedOptionMap.has(numericId);
        if (!chosen) {
          chosen = comp.selectedOptionHistory.some(
            (h: any) => Number(h) === numericId
          );
        }
      }

      b.option.selected = chosen;
      b.isSelected = chosen;
    }
  }

  forceDisableAllOptions(comp: BindingHost): void {
    comp.forceDisableAll.set(true);
    for (const binding of comp.optionBindings() ?? []) {
      if (binding.option) binding.option.active = false;
    }
    comp.clickService?.updateBindingSnapshots(comp);
    for (const opt of comp.optionsToDisplay ?? []) {
      if (opt) opt.active = false;
    }
    comp.cdRef.markForCheck();
  }

  clearForceDisableAllOptions(comp: BindingHost): void {
    comp.forceDisableAll.set(false);
    for (const binding of comp.optionBindings() ?? []) {
      if (binding.option) {
        binding.option.active = true;
      }
    }

    for (const opt of comp.optionsToDisplay ?? []) {
      if (opt) opt.active = true;
    }

    try {
      const qIndex = comp.currentQuestionIndex;
      this.lockState.unlockQuestion(qIndex);
    } catch (err: unknown) {
      console.error(
        'SharedOptionBindingService.clearForceDisableAllOptions unlockQuestion failed:',
        err
      );
    }

    comp.clickService?.updateBindingSnapshots(comp);
  }

  markRenderReady(comp: BindingHost, _reason: string = ''): void {
    const bindingsReady =
      Array.isArray(comp.optionBindings()) && comp.optionBindings().length > 0;

    const optionsReady =
      Array.isArray(comp.optionsToDisplay) && comp.optionsToDisplay.length > 0;

    if (bindingsReady && optionsReady) {
      comp.renderReady.set(true);
      comp.renderReadyChange.emit(true);
    }
  }

  // -- Inlined from OptionHydrationService --------------------------

  private toIdSet(
    saved:
      | Array<{ optionId?: number | string; selected?: boolean }>
      | null
      | undefined
  ): Set<number | string> {
    const set = new Set<number | string>();
    if (!saved?.length) return set;
    for (const s of saved) {
      if ((s as any)?.selected === false) continue;
      const id = s?.optionId;
      if (id !== undefined && id !== null) set.add(id);
    }
    return set;
  }

  /** Restore an answered question after a refresh or revisit (see BindingRehydrationService). */
  rehydrateUiFromState(comp: BindingHost, reason: string): void {
    this.rehydration.rehydrateUiFromState(comp, reason);
  }

  /** The services the extracted functions take (see binding/). */
  private get ctx(): BindingServices {
    return { clickHandler: this.clickHandler, answerEvaluation: this.answerEvaluation, explanationTextService: this.explanationTextService, feedbackService: this.feedbackService, optionBindingFactory: this.optionBindingFactory, optionService: this.optionService, questionResolution: this.questionResolution, quizService: this.quizService, selectedOptionService: this.selectedOptionService, lockState: this.lockState, selectionMessageService: this.selectionMessageService, verdicts: this.verdicts };
  }

}
