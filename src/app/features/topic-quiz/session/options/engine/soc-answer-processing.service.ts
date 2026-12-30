import { Service, inject } from '@angular/core';
import { Subscription } from 'rxjs';
import { filter, take } from 'rxjs/operators';

import { FeedbackProps, Option, QuestionType } from '@shared/models';
import { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';

import { SK_MULTI_PERFECT, SK_SEL_Q } from '@shared/constants/session-keys';
import { isOptionCorrect } from '@shared/utils/is-option-correct';
import { writeSessionString } from '@shared/utils/session-storage';

import { FeedbackService } from '@features/topic-quiz/session/services/feedback/feedback.service';
import { OptionClickHandlerService } from './option-click-handler.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import { TopicQuizTypeRegistry } from '@features/topic-quiz/session/services/api/topic-quiz-type-registry.service';
import {
  declaredCorrectCount,
  declaredIsMultiAnswer
} from '@shared/utils/question-type-authority';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import { allCorrectSelectedFromVerdict, selectedVerdictFor, authorizedOptionCorrectness, authorizedCorrectTextsFor } from '@features/topic-quiz/session/services/verdict/authorized-correctness';
import type { AnswerProcessingHost } from './answer-processing/answer-processing-host';
import { verdictStateForHost } from './answer-processing/verdict-state';
import { AnswerFetService } from './answer-processing/answer-fet.service';
import { AutoRevealService } from './answer-processing/auto-reveal.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuestionResolutionStateService } from '@features/topic-quiz/session/state/question-resolution-state.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { norm } from '@shared/utils/text-norm';

/**
 * Handles multi-answer and single-answer click processing logic.
 * Extracted from SharedOptionClickService.runOptionContentClick.
 */
@Service()
export class SocAnswerProcessingService {
  // ── injects ─────────────────────────────────────────────────────
  private clickHandler = inject(OptionClickHandlerService);
  private feedbackService = inject(FeedbackService);
  private quizService = inject(QuizService);
  private readonly fet = inject(AnswerFetService);
  private readonly autoReveal = inject(AutoRevealService);
  private readonly resolutionState = inject(QuestionResolutionStateService);
  private selectedOptionService = inject(SelectedOptionService);
  private selectionMessageService = inject(SelectionMessageService);
  private verdicts = inject(QuestionVerdictService);
  private typeRegistry = inject(TopicQuizTypeRegistry);

  /**
   * Questions with a terminal-repaint wait outstanding, keyed by quiz+question.
   *
   * Every click on an unfinished multi-answer question registers the intent to
   * repaint, but only one wait may exist per question — otherwise the completing
   * verdict is answered once per click. Entries are removed when the wait fires
   * (the stream is `take(1)`), so this never accumulates.
   */
  private readonly pendingRespreads = new Map<string, Subscription>();

  // ── public methods ──────────────────────────────────────────────

  /**
   * Was the clicked single-answer option correct?
   *
   * The verdict for the user's OWN selection answers this directly — it is the
   * one fact a check discloses about a pick. The bank scan below is the
   * compatibility path for when nothing has been checked yet.
   *
   * Formerly `isPristineSingleCorrect`, which named the fallback as if it were
   * the authority.
   */
  private isSingleAnswerClickCorrect(
    comp: AnswerProcessingHost,
    index: number,
    qIdx: number,
    displayIdx: number,
    isShuffled: boolean
  ): boolean {
    const clickedText = norm(comp.optionBindings()?.[index]?.option?.text);

    // AUTHORIZED. `undefined` means this pick carries no verdict yet, which is
    // not the same as a wrong pick — hence the explicit check.
    const own = selectedVerdictFor(
      verdictStateForHost(this.verdicts, this.quizService.quizId, comp),
      comp.optionBindings()?.[index]?.option?.text
    );
    if (own !== undefined) return own;

    // REMOVE WITH THE IDLE/CHECKING/ERROR CLEANUP — the pre-verdict path. The
    // several question-text candidates below exist because currentQuestion can
    // be stale right after navigation, and because shuffle reorders display.
    try {
      const clickedBinding = comp.optionBindings()?.[index];
      if (isOptionCorrect(clickedBinding?.option)) {
        return true;
      } else if (clickedText) {
        const candidates = isShuffled
          ? [
              comp.currentQuestion()?.questionText,
              this.quizService?.getQuestionsInDisplayOrder?.()?.[displayIdx]
                ?.questionText,
              this.quizService?.shuffledQuestions?.[displayIdx]?.questionText,
              this.quizService?.questions?.[qIdx]?.questionText
            ]
          : [
              this.quizService?.questions?.[qIdx]?.questionText,
              this.quizService?.getQuestionsInDisplayOrder?.()?.[qIdx]
                ?.questionText,
              comp.currentQuestion()?.questionText
            ];
        // AUTHORIZED, PER-OPTION (S5-pre). The candidate list stays: it exists
        // to find the question identity under shuffle, not to find the answer.
        // What changed is who is asked — the verdict about the clicked option,
        // never the client answer key. `null` (unknown) is not `true`.
        for (const qText of candidates) {
          if (!qText) continue;
          if (
            authorizedOptionCorrectness(this.verdicts, this.quizService.quizId, 
              qText,
              clickedText
            ) === true
          ) {
            return true;
          }
        }
      }
    } catch (err: unknown) {
      console.error(
        'processSingleAnswerClick pristine-correct check failed:',
        err
      );
    }
    return false;
  }

  /**
   * Single-answer correct-click binding update: disable all non-correct options,
   * rebuild every binding with fresh refs (selected/highlight from click +
   * history), and persist the selections. Extracted verbatim.
   */
  private applySingleAnswerCorrectBindings(
    comp: AnswerProcessingHost,
    index: number,
    qIdx: number,
    correctSet: Set<number>
  ): void {
    const disabledSetRef = this.ensureDisabledSet(comp, qIdx);
    disabledSetRef.clear();
    const currentBindings: any[] = Array.isArray(comp.optionBindings())
      ? comp.optionBindings()
      : typeof comp.optionBindings() === 'function'
        ? comp.optionBindings()
        : [];
    for (let i = 0; i < currentBindings.length; i++) {
      if (!correctSet.has(i)) disabledSetRef.add(i);
    }

    const durableClicks = comp._multiSelectByQuestion?.get(qIdx);
    const historySet = new Set<number>(durableClicks ?? []);

    // Replace with NEW array of NEW binding objects so OnPush children re-render.
    const newBindings = currentBindings.map((ob: any, bi: number) => {
      const isCorrectBinding = correctSet.has(bi);
      const isClicked = bi === index;
      const wasPreviouslyClicked =
        historySet.has(bi) && !isClicked && !isCorrectBinding;
      return {
        ...ob,
        disabled: !isCorrectBinding,
        isSelected: isClicked,
        option: ob?.option
          ? {
              ...ob.option,
              selected: isClicked,
              highlight: isClicked || wasPreviouslyClicked,
              showIcon: isClicked || wasPreviouslyClicked
            }
          : ob?.option
      };
    });
    comp.optionBindings.set(newBindings);

    this.persistSingleAnswerSelections(
      qIdx,
      index,
      newBindings,
      historySet,
      correctSet
    );
  }

  /** Persist the single-answer correct selections to sessionStorage + history. */
  private persistSingleAnswerSelections(
    qIdx: number,
    index: number,
    newBindings: any[],
    historySet: Set<number>,
    correctSet: Set<number>
  ): void {
    try {
      const toSave: any[] = [];
      for (let bi = 0; bi < newBindings.length; bi++) {
        const nb = newBindings[bi];
        if (!nb?.option) continue;
        const isCorrectBinding = correctSet.has(bi);
        const isClicked = bi === index;
        const wasPreviouslyClicked =
          historySet.has(bi) && !isClicked && !isCorrectBinding;
        if (isClicked || wasPreviouslyClicked) {
          toSave.push({
            optionId: nb.option.optionId,
            text: nb.option.text,
            displayIndex: bi,
            questionIndex: qIdx,
            selected: isClicked,
            highlight: true,
            showIcon: true,
            correct: isCorrectBinding
          });
        }
      }
      if (toSave.length > 0) {
        sessionStorage.setItem(SK_SEL_Q + qIdx, JSON.stringify(toSave));
        this.selectedOptionService.addToSelectionHistory(qIdx, toSave as any[]);
      }
    } catch (err: unknown) {
      console.error('processSingleAnswerClick selection-persist failed:', err);
    }
  }

  /** Ensure the per-question disabled set exists and return it. Shared pattern. */
  private ensureDisabledSet(comp: AnswerProcessingHost, qIdx: number): Set<number> {
    if (!comp.disabledOptionsPerQuestion.has(qIdx)) {
      comp.disabledOptionsPerQuestion.set(qIdx, new Set<number>());
    }
    return comp.disabledOptionsPerQuestion.get(qIdx)!;
  }

  /**
   * Apply the computed multi-answer binding updates: stamp isSelected/isCorrect/
   * disabled onto fresh binding refs, suppressing disabled on unselected options
   * when the question isn't fully answered yet (Q2/Q4 guard). Verbatim.
   */
  private applyMultiAnswerBindingUpdates(
    comp: AnswerProcessingHost,
    bindingUpdates: any[],
    suppressDisableForUnselected: boolean,
    durableSet: Set<number>
  ): void {
    comp.optionBindings.set(
      comp.optionBindings().map((ob: OptionBindings, bi: number) => {
        let disabledFinal = bindingUpdates[bi].disabled;
        if (
          suppressDisableForUnselected &&
          disabledFinal &&
          !durableSet.has(bi)
        ) {
          disabledFinal = false;
        }
        return {
          ...ob,
          isSelected: bindingUpdates[bi].isSelected,
          isCorrect: bindingUpdates[bi].isCorrect,
          disabled: disabledFinal,
          option: ob.option
            ? {
                ...ob.option,
                ...bindingUpdates[bi].optionOverrides
              }
            : ob.option
        };
      })
    );
  }

  /**
   * Build the multi-answer feedback display from pristine indices (the clicked
   * binding's option can be stale on the 2nd correct click; pristine indices are
   * the source of truth). Sets comp._feedbackDisplay. Verbatim.
   */
  private buildMultiAnswerFeedbackDisplay(
    comp: AnswerProcessingHost,
    index: number,
    binding: any,
    effectiveCorrectIndices: number[],
    feedbackText: string
  ): void {
    const correctMessage = this.feedbackService.setCorrectMessage(
      (comp.optionsToDisplay ?? []).filter(
        (o: Option) => o && typeof o === 'object'
      ),
      comp.currentQuestion()!
    );
    const freshOption =
      comp.optionBindings()?.[index]?.option ?? binding.option;

    // Only ever asks about the option the user just clicked, which is exactly
    // what a verdict discloses for a selection. Membership of a full
    // correct-index set was a much bigger fact than the question needed.
    //
    // `undefined` means no verdict has been recorded for this pick yet, which
    // is not the same as "wrong" — hence the explicit check rather than a
    // truthiness test.
    // REMOVE THE FALLBACK WITH THE IDLE/CHECKING/ERROR CLEANUP.
    const authorizedClicked = selectedVerdictFor(
      verdictStateForHost(this.verdicts, this.quizService.quizId, comp),
      freshOption?.text
    );
    const isClickedCorrect =
      authorizedClicked !== undefined
        ? authorizedClicked
        : new Set(effectiveCorrectIndices).has(index);
    comp._feedbackDisplay = {
      idx: index,
      optionId: freshOption?.optionId,
      config: {
        feedback: feedbackText,
        showFeedback: true,
        correctMessage,
        selectedOption: { ...freshOption, correct: isClickedCorrect },
        options: comp.optionsToDisplay ?? [],
        question: comp.currentQuestion() ?? null,
        idx: index
      } as FeedbackProps
    };
    // Deterministic render: _feedbackDisplay is a plain field; force CD so the
    // multi-answer FET re-renders regardless of machine timing (zoneless).
    comp.cdRef?.markForCheck();
  }

  /** Push the multi-answer selection message (built from pristine correctness). Verbatim. */
  private pushMultiAnswerSelectionMessage(
    comp: AnswerProcessingHost,
    qIdx: number,
    effectiveCorrectIndices: number[],
    durableSet: Set<number>
  ): void {
    const optsForMsg: Option[] = comp
      .optionBindings()
      .map((ob: OptionBindings, bi: number) => ({
        ...ob.option,
        correct: new Set(effectiveCorrectIndices).has(bi),
        selected: durableSet.has(bi)
      })) as Option[];
    const selMsg = this.selectionMessageService.computeFinalMessage({
      index: qIdx,
      total: this.quizService?.totalQuestions() ?? 0,
      qType: QuestionType.MultipleAnswer,
      opts: optsForMsg
    });
    this.selectionMessageService.pushMessage(selMsg, qIdx);
  }

  /**
   * Resolve the live question for an index: prefer the component's current
   * question, then the display-order question at primaryIdx, then the canonical
   * question at qIdx. Shared by the multi-answer pristine helpers.
   */
  private resolveLiveQuestion(
    comp: AnswerProcessingHost,
    primaryIdx: number,
    qIdx: number
  ): any {
    return (
      comp.currentQuestion() ??
      this.quizService?.getQuestionsInDisplayOrder?.()?.[primaryIdx] ??
      this.quizService?.questions?.[qIdx]
    );
  }

  /**
   * Whether every correct option for the question is in the durable
   * selection set — PERFECT, from the AUTHORIZED verdict on the user's own
   * selections (`allCorrectSelectedFromVerdict`/`selectedVerdictFor`), not a
   * `quizInitialState` bank comparison; that fallback was removed in
   * `0fde8ed1` (see `durable-perfect-authority.spec.ts`, which pins this).
   */
  private computeAllCorrectInDurable(
    comp: AnswerProcessingHost,
    qIdx: number,
    displayIdx: number,
    durableSet: Set<number>,
    effectiveCorrectIndices: number[]
  ): boolean {
    let allCorrectInDurable =
      effectiveCorrectIndices.length > 0 &&
      effectiveCorrectIndices.every((ci: number) => durableSet.has(ci));
    try {
      const liveQAC: any = this.resolveLiveQuestion(comp, displayIdx, qIdx);
      const bindingsAC: any[] = comp.optionBindings() ?? [];
      if (bindingsAC.length) {
        // WHICH OPTIONS COUNT AS SELECTED — unchanged, and load-bearing.
        //
        // The live durable set UNION the cross-visit snapshot. durableSet resets
        // on navigation, so on a REVISIT it holds only the just-clicked option;
        // folding in uiSelectedTexts is what lets a COMPLETING click on revisit
        // register as all-correct. Distinct texts (not a counter) keep a partial
        // from ever reaching the full count.
        const selectedTexts = new Set<string>();
        for (const selIdx of durableSet) {
          const txt = norm(bindingsAC[selIdx]?.option?.text);
          if (txt) selectedTexts.add(txt);
        }
        for (const t of this.selectedOptionService.uiSelectedTextsForQuestion(
          displayIdx
        ) ?? []) {
          const n = norm(t);
          if (n) selectedTexts.add(n);
        }

        // AUTHORIZED PATH.
        //
        // This asks for PERFECT, not the verdict's own correct/incorrect: every
        // required answer present AND nothing wrong picked. `isResolvedCorrect`
        // alone is the audited SUPERSET rule and would call "2 correct + 1
        // wrong" perfect — which drops the red incorrect repaint on revisit that
        // the no-incorrect guard exists to preserve.
        //
        // Both halves are facts about the user's OWN selections, so nothing here
        // asks about an option they never touched.
        const quizId = (this.quizService as any)?.quizId as string | undefined;
        const questionText = liveQAC?.questionText as string | undefined;
        const state =
          quizId && questionText
            ? this.verdicts.verdictFor(quizId, questionText)
            : null;

        const authorizedAll = allCorrectSelectedFromVerdict(state);
        if (authorizedAll !== null) {
          const anyWrongPicked = [...selectedTexts].some(
            (t) => selectedVerdictFor(state, t) === false
          );
          return authorizedAll && !anyWrongPicked;
        }

        // NO USABLE SNAPSHOT — but the question may already have been completed
        // earlier this session, which is a different fact from what the newest
        // check reports. The bank comparison that used to answer here rebuilt
        // the correct set from the answer key; the session latch answers the
        // same question and can only be set by an authorized verdict.
        //
        // PERFECT still means nothing wrong was picked, so the no-incorrect
        // guard is kept against whatever verdicts the user's own picks carry.
        if (this.selectionMessageService.isCompletedInSession(displayIdx)) {
          const anyWrongPickedLatched = [...selectedTexts].some(
            (t) => selectedVerdictFor(state, t) === false
          );
          allCorrectInDurable = !anyWrongPickedLatched;
        }
      }
    } catch (err: unknown) {
      console.error(
        'processMultiAnswerClick allCorrectInDurable check failed:',
        err
      );
    }
    return allCorrectInDurable;
  }

  /**
   * Repaint every binding once the question is authorized-complete: correct
   * options enabled and active, the rest disabled.
   *
   * ── Why this waits for the verdict ─────────────────────────────────
   *
   * This used to run from the click, taking a correct-index set built at click
   * time. Under the API adapter the check is still in flight then — the phase is
   * `checking`, so nothing is authorized — which meant the indices came from the
   * local bank. The repaint was only ever synchronous BECAUSE the answer key was
   * in the browser, so it could not have survived the key's removal.
   *
   * It now runs when the terminal verdict lands, where `correctOptionTexts` is
   * the authorized reveal. Correct options are matched by TEXT, so shuffling or
   * any reordering of the display cannot misplace the repaint.
   */
  private respreadBindingsOnAllCorrect(
    comp: AnswerProcessingHost,
    correctTexts: ReadonlySet<string>
  ): void {
    queueMicrotask(() => {
      comp.optionBindings.set(
        (comp.optionBindings() ?? []).map((b: OptionBindings) => {
          const isCorrectOption = correctTexts.has(
            norm((b.option as any)?.text)
          );
          return {
            ...b,
            disabled: !isCorrectOption,
            isCorrect: isCorrectOption,
            option: b.option
              ? {
                  ...b.option,
                  active: isCorrectOption
                }
              : b.option
          };
        })
      );
      comp.cdRef.detectChanges();
    });
  }

  /**
   * Repaint now if the verdict is already terminal, otherwise when it arrives.
   *
   * Both branches are real. The API adapter leaves the check in flight across
   * the whole click, so the repaint is deferred; the local adapter resolves
   * during the same click, BEFORE this runs, so its arrival event has already
   * been and gone — subscribing alone would wait for something that will never
   * come again.
   */
  private scheduleTerminalRespread(comp: AnswerProcessingHost): void {
    const quizId = (this.quizService as any)?.quizId as string | undefined;
    const questionText = comp?.currentQuestion?.()?.questionText as
      | string
      | undefined;
    if (!quizId || !questionText) return;

    const already = this.verdicts.verdictFor(quizId, questionText);
    if (this.shouldRespreadForVerdict(already)) {
      this.respreadFromVerdict(comp, questionText, already);
      return;
    }

    // ONE pending wait per question. Every click on an unfinished multi-answer
    // question passes through here, and without this the completing verdict
    // would be answered by one subscription per click.
    const key = `${quizId} ${norm(questionText)}`;
    if (this.pendingRespreads.has(key)) return;

    const sub = this.verdicts.terminalVerdicts$
      .pipe(
        filter(
          (e) =>
            e.quizId === quizId && norm(e.questionText) === norm(questionText)
        ),
        take(1)
      )
      .subscribe((e) => {
        this.pendingRespreads.delete(key);
        if (this.shouldRespreadForVerdict(e.state)) {
          this.respreadFromVerdict(comp, questionText, e.state);
        }
      });

    if (sub.closed) this.pendingRespreads.delete(key);
    else this.pendingRespreads.set(key, sub);
  }

  /**
   * The old gate, expressed in authorized terms.
   *
   * `computeAllCorrectInDurable` asked for PERFECT rather than the superset
   * rule — every correct option selected AND nothing wrong — because a wrong
   * pick must keep its red repaint instead of being greyed out with the losers.
   * That distinction is preserved here deliberately.
   */
  private shouldRespreadForVerdict(
    state: QuestionVerdictState | null
  ): boolean {
    if (!state || state.phase !== 'resolved') return false;
    if (state.isResolvedCorrect !== true) return false;

    for (const [, correct] of state.selectedVerdicts) {
      if (correct === false) return false;
    }
    return true;
  }

  /** Repaint, unless the component has moved on to another question. */
  private respreadFromVerdict(
    comp: AnswerProcessingHost,
    questionText: string,
    state: QuestionVerdictState
  ): void {
    // STALE GUARD, second layer. The verdict service already drops a response
    // that lost its generation race; this covers the other direction — a
    // response still current for ITS question arriving after the user has
    // navigated to a different one.
    const showing = comp?.currentQuestion?.()?.questionText as
      | string
      | undefined;
    if (!showing || norm(showing) !== norm(questionText)) return;

    this.respreadBindingsOnAllCorrect(
      comp,
      new Set(state.correctOptionTexts.map((t) => norm(t)))
    );
  }

  /**
   * AUTHORIZED recompute of the correct-option indices from the terminal
   * verdict's reveal (`getAuthorizedCorrectTextsForQuestion`), never
   * `quizInitialState` — upstream bindings can have mutated/missing correct
   * flags, and this used to rebuild from the bank instead; now it rebuilds
   * from the authorized reveal, which stays empty until terminal (S5-pre).
   * Returns the rebuilt indices only when they cover at least as many as we
   * had (avoid pathological text-match failures), else the input. Verbatim.
   */
  private recomputeEffectiveCorrectIndices(
    comp: AnswerProcessingHost,
    qIdx: number,
    effectiveCorrectIndices: number[]
  ): number[] {
    try {
      const liveQ: any = this.resolveLiveQuestion(comp, qIdx, qIdx);
      const bindings: any[] = comp.optionBindings() ?? [];
      if (bindings.length) {
        // AUTHORIZED REVEAL ONLY (S5-pre): empty until terminal, so the
        // existing indices survive untouched before the reveal.
        const pristineCorrectTexts =
          authorizedCorrectTextsFor(this.verdicts, this.quizService.quizId, 
            liveQ?.questionText
          );
        if (pristineCorrectTexts.size > 0) {
          const rebuilt: number[] = [];
          for (let i = 0; i < bindings.length; i++) {
            if (pristineCorrectTexts.has(norm(bindings[i]?.option?.text))) {
              rebuilt.push(i);
            }
          }
          if (
            rebuilt.length >= effectiveCorrectIndices.length &&
            rebuilt.length > 0
          ) {
            return rebuilt;
          }
        }
      }
    } catch (err: unknown) {
      console.error('processMultiAnswerClick pristine-recompute failed:', err);
    }
    return effectiveCorrectIndices;
  }

  /**
   * Q2/Q4 GUARD: while correct answers are still outstanding, suppress
   * disabled=true on bindings other than the clicked-incorrect one(s), so the
   * player can still pick the ones they have not found.
   *
   * THE VERDICT COUNTS WHAT IS LEFT. This rebuilt the correct set from the
   * bank and counted how many of them the player had selected — deriving a
   * remainder the server already reports directly, and reading the answer key
   * to do it.
   *
   * `remainingCorrectCount` is `null` until something has been checked, and
   * null is NOT zero. Zero would mean "nothing left to find" and would let the
   * remaining options be disabled on a question the player has barely started.
   * Unknown therefore keeps them enabled, which is the same permissive side
   * this guard has always taken.
   */
  private computeSuppressDisableForUnselected(
    comp: AnswerProcessingHost,
    qIdx: number,
    displayIdx: number,
    _durableSet: Set<number>
  ): boolean {
    try {
      const liveQS: any = this.resolveLiveQuestion(comp, displayIdx, qIdx);

      // Only a DECLARED multi-answer question can have answers outstanding.
      if (declaredIsMultiAnswer(liveQS) !== true) return false;

      const remaining =
        verdictStateForHost(this.verdicts, this.quizService.quizId, comp)?.remainingCorrectCount ?? null;
      if (remaining === null) return true; // unknown, not "none left"
      return remaining > 0;
    } catch (err: unknown) {
      console.error(
        'processMultiAnswerClick suppressDisable-guard failed:',
        err
      );
    }
    return false;
  }

  processMultiAnswerClick(params: {
    comp: AnswerProcessingHost;
    index: number;
    binding: any;
    qIdx: number;
    displayIdx: number;
    durableSet: Set<number>;
    effectiveCorrectIndices: number[];
    effectiveCorrectCount: number;
    isShuffled: boolean;
  }): void {
    const { comp, index, binding, qIdx, displayIdx, durableSet, isShuffled } =
      params;
    let { effectiveCorrectIndices } = params;

    effectiveCorrectIndices = this.recomputeEffectiveCorrectIndices(
      comp,
      qIdx,
      effectiveCorrectIndices
    );

    const { clickState, bindingUpdates } = this.applyMultiAnswerDisableState(
      comp,
      index,
      qIdx,
      displayIdx,
      durableSet,
      effectiveCorrectIndices
    );

    const suppressDisableForUnselected =
      this.computeSuppressDisableForUnselected(
        comp,
        qIdx,
        displayIdx,
        durableSet
      );
    this.applyMultiAnswerBindingUpdates(
      comp,
      bindingUpdates,
      suppressDisableForUnselected,
      durableSet
    );

    const feedbackText =
      this.clickHandler.generateMultiAnswerFeedbackText(clickState);
    this.buildMultiAnswerFeedbackDisplay(
      comp,
      index,
      binding,
      effectiveCorrectIndices,
      feedbackText
    );
    this.pushMultiAnswerSelectionMessage(
      comp,
      qIdx,
      effectiveCorrectIndices,
      durableSet
    );

    // All correct selected? (pristine TEXT-match count, not index-based.)
    const allCorrectInDurable = this.computeAllCorrectInDurable(
      comp,
      qIdx,
      displayIdx,
      durableSet,
      effectiveCorrectIndices
    );
    if (allCorrectInDurable) {
      this.fet.emitMultiAnswerFetOnAllCorrect(
        comp,
        qIdx,
        displayIdx,
        effectiveCorrectIndices,
        isShuffled
      );
    }

    this.restoreFeedbackDisplayAfterCD(comp);
    comp.showFeedback.set(true);
    comp.cdRef.detectChanges();

    // NOT gated on `allCorrectInDurable`: that decision is made at click time,
    // when nothing is authorized yet, so it still answers from the local bank.
    // The verdict decides both WHETHER and WHAT to repaint, so this only has to
    // register the intent to repaint.
    this.scheduleTerminalRespread(comp);

    this.autoReveal.triggerAllIncorrectsExhaustedAutoReveal(comp, index, qIdx, displayIdx);
  }

  /**
   * Compute the multi-answer click state, update the durable disabled set, mark
   * the question complete when all correct are now selected (before bindings, so
   * isDisabled() sees it), and compute the binding updates.
   *
   * ── Where these facts come from ────────────────────────────────────
   *
   * This used to take a full correct-index set and read every answer off it,
   * including options the user never touched. The verdict answers the same
   * questions with strictly less: a selection carries its own verdict, the
   * number of still-missing correct answers arrives WITHOUT naming them, and
   * the full set is disclosed only once the question is terminal — which is the
   * one moment this function actually needs it, to grey out the losers.
   *
   * COMPLETION, NOT PERFECT. `remaining` counts only MISSING correct answers,
   * so extra wrong picks still leave it at zero. That is the audited superset
   * rule, and it is exactly what the old index arithmetic did
   * (`correctIndices.length - correctSelected`), so the completion stamp keeps
   * firing on the same clicks as before.
   */
  private applyMultiAnswerDisableState(
    comp: AnswerProcessingHost,
    index: number,
    qIdx: number,
    displayIdx: number,
    durableSet: Set<number>,
    effectiveCorrectIndices: number[]
  ): { clickState: any; bindingUpdates: any[] } {
    const bindings: any[] = comp.optionBindings() ?? [];
    const authorized = this.authorizedMultiAnswerFacts(
      verdictStateForHost(this.verdicts, this.quizService.quizId, comp),
      bindings,
      index,
      durableSet
    );

    // REMOVE WITH THE IDLE/CHECKING/ERROR CLEANUP — the pre-verdict path. Note
    // the fallback is all-or-nothing: facts are never mixed across authorities.
    const clickState =
      authorized?.clickState ??
      this.clickHandler.computeMultiAnswerClickState(
        index,
        durableSet,
        effectiveCorrectIndices
      );
    const correctIdxs = authorized
      ? authorized.correctIndices
      : effectiveCorrectIndices;

    const disabledSetRef = this.ensureDisabledSet(comp, qIdx);
    this.clickHandler.updateDisabledSet(
      disabledSetRef,
      index,
      clickState.isClickedCorrect,
      clickState.remaining,
      bindings.length,
      correctIdxs
    );

    if (clickState.remaining === 0) {
      // NO COMPLETION HERE. `remaining` is bank-derived on this click — the
      // check is still in flight, so nothing has authorized a completion yet.
      // `SelectionVerdictCoordinator.applyAuthorizedMultiCompletion` sets it when the
      // verdict lands.
      //
      // RESOLVED still fires immediately: "the user has answered" follows from
      // their own interaction and needs no correctness. Same for the durable
      // session mirror, which is what a revisit rehydrates from.
      this.resolutionState.markQuestionResolved(displayIdx);
      writeSessionString(SK_MULTI_PERFECT + displayIdx, 'true');
    }

    const bindingUpdates = authorized
      ? this.buildAuthorizedBindingUpdates(
          bindings,
          durableSet,
          disabledSetRef,
          authorized.correctnessOf
        )
      : this.clickHandler.computeMultiAnswerBindingUpdates(
          bindings.length,
          durableSet,
          effectiveCorrectIndices,
          disabledSetRef
        );
    return { clickState, bindingUpdates };
  }

  /**
   * The multi-answer facts taken from the verdict, or null when the question
   * carries no usable one yet (idle/checking/error, or a state that cannot
   * answer for the clicked option) so the caller can fall back wholesale.
   *
   * Returning null rather than guessing is the point: an unchecked pick is not
   * a wrong pick.
   */
  private authorizedMultiAnswerFacts(
    state: QuestionVerdictState | null,
    bindings: any[],
    clickedIndex: number,
    durableSet: Set<number>
  ): {
    clickState: any;
    correctIndices: number[];
    correctnessOf: (bi: number) => boolean | null;
  } | null {
    const completed = allCorrectSelectedFromVerdict(state);
    if (!state || completed === null) return null;

    // TERMINAL ONLY. `correctOptionTexts` is empty for the whole of incomplete
    // play, so during partial selection there is no full set to read even here.
    const revealed =
      state.phase === 'resolved' || state.phase === 'expired'
        ? new Set(state.correctOptionTexts.map((t) => norm(t)))
        : null;

    const correctnessOf = (bi: number): boolean | null => {
      const text = bindings[bi]?.option?.text;
      if (revealed) return revealed.has(norm(text ?? ''));
      const own = selectedVerdictFor(state, text);
      return own !== undefined ? own : null;
    };

    // The clicked option is the one thing this must be sure about — it decides
    // whether the pick gets disabled. Unknown means defer, not "wrong".
    const clickedCorrect = correctnessOf(clickedIndex);
    if (clickedCorrect === null) return null;

    let remaining: number;
    if (completed) {
      remaining = 0;
    } else if (
      typeof state.remainingCorrectCount === 'number' &&
      state.remainingCorrectCount > 0
    ) {
      remaining = state.remainingCorrectCount;
    } else {
      return null; // not complete, yet cannot say what is outstanding
    }

    const correctIndices: number[] = [];
    if (revealed) {
      for (let bi = 0; bi < bindings.length; bi++) {
        if (correctnessOf(bi) === true) correctIndices.push(bi);
      }
    }

    let correctSelected = 0;
    let incorrectSelected = 0;
    for (const selIdx of durableSet) {
      const known = correctnessOf(selIdx);
      if (known === true) correctSelected++;
      else if (known === false) incorrectSelected++;
    }

    return {
      clickState: {
        clickedIndex,
        isClickedCorrect: clickedCorrect,
        correctSelected,
        incorrectSelected,
        remaining,
        correctIndices1Based: correctIndices.map((i) => i + 1)
      },
      correctIndices,
      correctnessOf
    };
  }

  /**
   * Per-binding updates with TRI-STATE correctness: an option that has neither
   * been picked nor been revealed stays unknown instead of being told it is
   * wrong. Consumers already test `=== true` for this reason — see
   * OptionBindings.isCorrect and option-lock-policy.applyAuthorizedCorrectness,
   * whose shape this mirrors.
   *
   * `highlight`/`showIcon` follow SELECTION only, exactly as before, so nothing
   * an untouched option renders depends on what the answer key says.
   */
  private buildAuthorizedBindingUpdates(
    bindings: any[],
    durableSet: Set<number>,
    disabledSet: Set<number>,
    correctnessOf: (bi: number) => boolean | null
  ): any[] {
    const updates: any[] = [];
    for (let bi = 0; bi < bindings.length; bi++) {
      const isInDurable = durableSet.has(bi);
      const known = correctnessOf(bi);
      updates.push({
        isSelected: isInDurable,
        isCorrect: known,
        disabled: disabledSet.has(bi),
        optionOverrides: {
          // Undefined, not false: this clears the bank's own flag off the copy
          // so it cannot stand in for a verdict that has not been given.
          correct: known ?? undefined,
          selected: isInDurable,
          highlight: isInDurable,
          showIcon: isInDurable
        }
      });
    }
    return updates;
  }

  /** Restore _feedbackDisplay after the synchronous CD pass clears it (microtask). */
  private restoreFeedbackDisplayAfterCD(comp: AnswerProcessingHost): void {
    const savedFeedback = comp._feedbackDisplay;
    queueMicrotask(() => {
      comp._feedbackDisplay = savedFeedback;
      comp.cdRef.detectChanges();
    });
  }

  /**
   * Processes a single-answer option click: pristine correctness check,
   * FET emission, timer stop, option disable/highlight, session persistence.
   */
  processSingleAnswerClick(params: {
    comp: AnswerProcessingHost;
    index: number;
    qIdx: number;
    displayIdx: number;
    durableSet: Set<number>;
    effectiveCorrectIndices: number[];
    isShuffled: boolean;
  }): void {
    // `effectiveCorrectIndices` stays on the params type because the
    // multi-answer route below still consumes it; the single-answer path no
    // longer needs it at all.
    const { comp, index, qIdx, displayIdx, isShuffled } = params;

    // If pristine data says this is multi-answer, route there instead (avoids
    // locking the remaining options before the 2nd correct is picked).
    if (this.routeToMultiIfPristineMulti(params)) return;

    if (
      this.isSingleAnswerClickCorrect(comp, index, qIdx, displayIdx, isShuffled)
    ) {
      // THE CORRECT SET IS THE CLICK.
      //
      // A single-answer question has exactly one correct option — a
      // multi-answer one was routed away above — and we only reach here
      // because the clicked option is that one. So scanning the bank to
      // rediscover it answered a question we had already answered.
      //
      // It was also a latent break: with correctness absent from the options
      // (the shape /questions returns) the scan produced an EMPTY set, and
      // `disabled: !isCorrectBinding` would then have disabled every option
      // including the user's correct pick.
      this.handleSingleAnswerCorrect(
        comp,
        index,
        qIdx,
        displayIdx,
        new Set([index])
      );
      return;
    }

    // All-incorrects-exhausted auto-reveal (shared helper).
    this.autoReveal.triggerAllIncorrectsExhaustedAutoReveal(comp, index, qIdx, displayIdx);
  }

  /**
   * If pristine data says the question is actually multi-answer, route the click
   * through processMultiAnswerClick (which only locks incorrects after all
   * correct are selected) and return true. Verbatim from the single-answer guard.
   */
  private routeToMultiIfPristineMulti(params: {
    comp: AnswerProcessingHost;
    index: number;
    qIdx: number;
    displayIdx: number;
    durableSet: Set<number>;
    effectiveCorrectIndices: number[];
    isShuffled: boolean;
  }): boolean {
    const {
      comp,
      index,
      qIdx,
      displayIdx,
      durableSet,
      effectiveCorrectIndices,
      isShuffled
    } = params;
    try {
      const liveQText =
        comp.currentQuestion()?.questionText ??
        this.quizService?.getQuestionsInDisplayOrder?.()?.[displayIdx]
          ?.questionText ??
        this.quizService?.questions?.[qIdx]?.questionText;
      // TYPE IS DECLARED, NOT COUNTED.
      //
      // This asked the bank for the correct set and inferred multi-answer from
      // its SIZE — cardinality standing in for type. A declared MULTIPLE
      // question with one correct option is still multiple, and once the bank
      // is gone the set is empty and every question routes single.
      //
      // Only `true` routes to the multi path. An undeclared type stays on the
      // single path, which is where it was already headed.
      const liveQ =
        comp.currentQuestion() ??
        this.quizService?.getQuestionsInDisplayOrder?.()?.[displayIdx] ??
        this.quizService?.questions?.[qIdx];

      if (declaredIsMultiAnswer(liveQ) === true) {
        // The correct INDICES are not resolved here any more. Rebuilding them
        // needed the answer key, and the caller already passes the set it
        // resolved; the count comes from the declared cardinality the API
        // publishes (never WHICH options, only how many).
        const declaredCount = declaredCorrectCount(
          this.typeRegistry,
          liveQText
        );

        this.processMultiAnswerClick({
          comp,
          index,
          binding: comp.optionBindings()?.[index],
          qIdx,
          displayIdx,
          durableSet,
          effectiveCorrectIndices,
          effectiveCorrectCount:
            declaredCount ?? effectiveCorrectIndices.length,
          isShuffled
        });
        return true;
      }
    } catch (err: unknown) {
      console.error('processSingleAnswerClick multi-answer guard failed:', err);
    }
    return false;
  }

  /**
   * Single-answer correct click: score + open FET gates, resolve the question,
   * emit the FET, apply the correct-bindings, and run CD. Extracted verbatim.
   */
  private handleSingleAnswerCorrect(
    comp: AnswerProcessingHost,
    index: number,
    qIdx: number,
    displayIdx: number,
    correctSet: Set<number>
  ): void {
    this.fet.scoreAndOpenFet(comp, qIdx, displayIdx, false);

    const singleFetQuestion =
      comp.currentQuestion() ??
      comp.getQuestionAtDisplayIndex?.(displayIdx) ??
      this.quizService?.getQuestionsInDisplayOrder?.()?.[displayIdx];

    this.fet.emitSingleAnswerFet(comp, displayIdx, singleFetQuestion);
    this.applySingleAnswerCorrectBindings(comp, index, qIdx, correctSet);
    comp.cdRef?.detectChanges?.();
  }

}
