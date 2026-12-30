import { Service, inject } from '@angular/core';



import { ExplanationTextService } from '@features/topic-quiz/session/services/explanation/explanation-text.service';
import { NextButtonStateService } from '@features/topic-quiz/session/state/next-button-state.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import { TopicQuizTypeRegistry } from '@features/topic-quiz/session/services/api/topic-quiz-type-registry.service';
import {
  allCorrectSelectedFromVerdict,
  authorizedOptionCorrectness,
  authorizedCorrectTextsFor
} from '@features/topic-quiz/session/services/verdict/authorized-correctness';
import type { AnswerProcessingHost } from './answer-processing-host';
import { verdictStateForHost } from './verdict-state';
import { AnswerFetService } from './answer-fet.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { TimerService } from '@features/topic-quiz/session/services/timer/timer.service';
import { norm } from '@shared/utils/text-norm';

/**
 * The auto-reveal that follows when every wrong option has been picked: decides whether the question may be revealed, then enters the reveal state (timer, Next,
 * selection message), writes the explanation through AnswerFetService and repaints the bindings. Moved out of SocAnswerProcessingService unchanged.
 */
@Service()
export class AutoRevealService {
  private explanationTextService = inject(ExplanationTextService);
  private nextButtonStateService = inject(NextButtonStateService);
  private quizService = inject(QuizService);
  private readonly fet = inject(AnswerFetService);
  private selectedOptionService = inject(SelectedOptionService);
  private selectionMessageService = inject(SelectionMessageService);
  private timerService = inject(TimerService);
  private verdicts = inject(QuestionVerdictService);
  private typeRegistry = inject(TopicQuizTypeRegistry);

  /**
   * AUTO-REVEAL helper: when the user has selected every incorrect option
   * for the given question, auto-highlight every canonical correct option,
   * emit FET, and stop the timer. Works for both single- and multi-answer
   * questions — the size of pristineCorrectTextsAR can be 1 (single) or N
   * (multi). Score is NOT incremented (user didn't fully pick correctly).
   *
   * Called from both processSingleAnswerClick (incorrect-click tail) and
   * processMultiAnswerClick to share a single auto-reveal implementation.
   */
  triggerAllIncorrectsExhaustedAutoReveal(
    comp: AnswerProcessingHost,
    index: number,
    qIdx: number,
    displayIdx: number
  ): void {
    try {
      const ctxAR = this.computeAutoRevealContext(comp, index, qIdx);
      if (!ctxAR) return;
      const {
        bindingsAR,
        bindingNormsAR,
        pristineCorrectTextsAR,
        isMultiModeAR
      } = ctxAR;

      // ── COMPLETE, BUT NOT REVEALABLE ─────────────────────────────────
      //
      // The server said the response is finished and released no answers with
      // it. End the FLOW — the clock stops and the player may move on — and
      // stop there. Painting needs an authorized set; there is none, so the
      // options keep whatever they already show rather than being greyed out
      // against an empty one. Neutral until the reveal is authorized.
      if (ctxAR.revealable === false) {
        try {
          this.timerService.stopTimer?.(undefined, {
            force: true,
            bypassAntiThrash: true
          });
        } catch {
          /* a stopped clock must not break the flow */
        }
        this.nextButtonStateService.setNextButtonState(true);
        this.selectionMessageService.forceNextButtonMessage(qIdx);
        return;
      }

      // ── THE TERMINAL PATH IS FOR A FINISHED QUESTION ONLY ─────────────
      //
      // "Every incorrect option has been selected" ends a SINGLE-answer
      // question: nothing is left to find, and the lone survivor is the answer.
      // On a MULTI-answer question it ends nothing — the options still unpicked
      // are the correct ones the user has not found yet.
      //
      // DI Q3 and Directives Q8 have three correct options and ONE wrong one,
      // so clicking that wrong option satisfied the condition on the user's very
      // first click. Everything below then ran: the timer stopped, FET emitted,
      // and applyMultiAnswerLockBindings set `disabled: !wasPicked` on the three
      // correct options they had yet to find. The question was over before they
      // could answer it. That shipped and is live.
      //
      // COMPLETION IS ASKED, NOT COUNTED. The verdict answers it under the
      // superset rule — every correct option selected, extra wrong picks
      // tolerated — which is why one wrong pick does not disqualify a question
      // the user can still finish.
      //
      // UNKNOWN IS NOT COMPLETE. idle/checking/error answer null, and null must
      // leave the question open rather than lock it on a guess. Under the API
      // adapter the check is still in flight at click time, so null is the
      // ordinary case here, not an edge one.
      if (
        isMultiModeAR &&
        allCorrectSelectedFromVerdict(verdictStateForHost(this.verdicts, this.quizService.quizId, comp)) !==
          true
      ) {
        return;
      }

      // All incorrects exhausted — auto-reveal the correct answer(s).
      const { correctIdxsAR, correctSetAR, historySetAR } =
        this.enterAutoRevealState(
          comp,
          index,
          qIdx,
          displayIdx,
          bindingsAR,
          bindingNormsAR,
          pristineCorrectTextsAR,
          isMultiModeAR
        );

      // Resolve and emit the FET text FIRST while bindings are still
      // stable. The binding rebuild below must be synchronous (not
      // deferred via queueMicrotask) because detectChanges() triggers
      // effects that can overwrite the bindings before the microtask
      // runs — wiping _autoRevealedCorrect and the green highlight.
      const fetQuestionAR =
        comp.currentQuestion() ??
        comp.getQuestionAtDisplayIndex?.(displayIdx) ??
        this.quizService?.getQuestionsInDisplayOrder?.()?.[displayIdx];
      const fetTextAR = this.fet.resolveAutoRevealFetText(
        comp,
        displayIdx,
        correctIdxsAR,
        isMultiModeAR,
        fetQuestionAR
      );

      // Shared FET write (same sequence as the process*AnswerClick paths).
      if (fetTextAR) {
        this.fet.writeResolvedFet(displayIdx, fetTextAR, fetQuestionAR);
      }

      // Synchronous binding rebuild — MUST happen after FET emission and NOT be
      // deferred (detectChanges() effects would overwrite deferred bindings,
      // wiping _autoRevealedCorrect).
      this.applyAutoRevealBindings(
        comp,
        bindingsAR,
        correctSetAR,
        historySetAR,
        index,
        isMultiModeAR
      );

      setTimeout(() => {
        try {
          comp.emitExplanation?.(qIdx, true);
        } catch {
          /* ignore */
        }
      }, 0);

      comp.cdRef?.detectChanges?.();
    } catch (err: unknown) {
      console.error('auto-reveal failed:', err);
    }
  }

  /**
   * Detection phase for the all-incorrects-exhausted auto-reveal. Returns the
   * binding context when every incorrect option has been selected (the trigger
   * condition), or null to bail out. Extracted verbatim.
   */
  private computeAutoRevealContext(
    comp: AnswerProcessingHost,
    index: number,
    qIdx: number
  ): {
    bindingsAR: any[];
    bindingNormsAR: string[];
    pristineCorrectTextsAR: Set<string>;
    isMultiModeAR: boolean;
    /** False when the question is COMPLETE but its answers are not released. */
    revealable: boolean;
  } | null {
    const liveQAR: any =
      comp.currentQuestion() ??
      this.quizService?.getQuestionsInDisplayOrder?.()?.[qIdx] ??
      this.quizService?.questions?.[qIdx];
    const bindingsAR: any[] = Array.isArray(comp.optionBindings())
      ? comp.optionBindings()
      : typeof comp.optionBindings() === 'function'
        ? comp.optionBindings()
        : [];
    if (!bindingsAR.length) return null;

    // Pre-compute normalized texts for all bindings (avoids repeated
    // norm() calls in the multiple loops below).
    const bindingNormsAR: string[] = bindingsAR.map((b: any) =>
      norm(b?.option?.text)
    );

    // AUTHORIZED REVEAL (S5-pre).
    //
    // Two things used to come from the client answer key here: whether this is
    // a multi-answer question, and which options are incorrect. Neither needs
    // the key.
    //
    //   multi/single   the DECLARED type — cardinality without identities
    //   incorrect      either the authorized correct set (once terminal), or
    //                  the options the server judged wrong among the user's
    //                  OWN picks, which they have already earned
    //
    // That second route is what keeps the single-answer "all wrong options
    // exhausted" reveal working with nothing else authorized: if every option
    // but one has been picked and judged wrong, the survivor is the answer by
    // deduction from the user's own verdicts — not by reading a key.
    const authorizedCorrectAR =
      authorizedCorrectTextsFor(this.verdicts, this.quizService.quizId, 
        liveQAR?.questionText
      );
    // TRI-STATE, deliberately not collapsed: a null declared type means it has
    // not loaded, which is neither single nor multi. Route 2 below demands a
    // KNOWN single, so unknown declines the reveal instead of guessing.
    const declaredMultiAR: boolean | null =
      this.typeRegistry.isMultiAnswer(liveQAR?.questionText) ?? null;
    const isMultiModeAR = declaredMultiAR === true;

    // Collect every selected text for this question. For single-answer,
    // selectedOptionsMap holds only the latest click (each click replaces
    // the previous), so we MUST read from comp._multiSelectByQuestion —
    // a Set<number> of every clicked binding index for this qIdx.
    const selectedTextsAR = new Set<string>();
    const durableClicksAR0: Set<number> | undefined =
      comp._multiSelectByQuestion?.get(qIdx);
    if (durableClicksAR0) {
      for (const ci of durableClicksAR0) {
        const tx = bindingNormsAR[ci];
        if (tx) selectedTextsAR.add(tx);
      }
    }
    // Belt-and-suspenders: also include the just-clicked option in case
    // the durable set hasn't been populated yet on this CD cycle.
    const clickedTextAR =
      bindingNormsAR[index] ??
      norm(comp.optionBindings()?.[index]?.option?.text);
    if (clickedTextAR) selectedTextsAR.add(clickedTextAR);
    // And merge any in-memory map entries.
    const selectionsAR =
      this.selectedOptionService.getSelectedOptionsForQuestion(qIdx) ?? [];
    for (const s of selectionsAR) {
      const tx = norm(s?.text);
      if (tx) selectedTextsAR.add(tx);
    }

    // ── ROUTE 1: the reveal is already authorized ────────────────────
    //
    // A terminal verdict released the correct set, so "incorrect" is simply
    // everything outside it — the original rule, on authorized data.
    if (authorizedCorrectAR.size > 0) {
      const incorrectTextsAR = new Set<string>();
      for (let i = 0; i < bindingsAR.length; i++) {
        const tx = bindingNormsAR[i];
        if (tx && !authorizedCorrectAR.has(tx)) incorrectTextsAR.add(tx);
      }
      if (incorrectTextsAR.size === 0) return null;
      const allIncorrectSelected = [...incorrectTextsAR].every((t) =>
        selectedTextsAR.has(t)
      );
      if (!allIncorrectSelected) return null;

      return {
        bindingsAR,
        bindingNormsAR,
        pristineCorrectTextsAR: authorizedCorrectAR,
        isMultiModeAR,
        revealable: true
      };
    }

    // ── ROUTE 2: COMPLETE, but the answers are not released ──────────
    //
    // The server can tell us a question is finished without telling us what
    // the answers are: `incomplete` with `remainingCorrectCount === 0` means
    // nothing is left to find, and it carries no correct set.
    //
    // Those are two different facts and they get two different gates. The
    // FLOW may end — stop the clock, let the player move on — while the
    // PAINTING must not, because there is no authorized set to paint and an
    // empty one would grey out every option. `revealable: false` says exactly
    // that, and the caller honours it.
    if (
      allCorrectSelectedFromVerdict(verdictStateForHost(this.verdicts, this.quizService.quizId, comp)) ===
      true
    ) {
      return {
        bindingsAR,
        bindingNormsAR,
        pristineCorrectTextsAR: new Set<string>(),
        isMultiModeAR,
        revealable: false
      };
    }

    // ── ROUTE 3: nothing authorized yet — deduce, or decline ──────────
    //
    // Only ever valid for a SINGLE-answer question. On a multi-answer one the
    // unpicked options are the correct ones still to find, which is the exact
    // bug this gate exists to prevent, so an unauthorized multi never reveals.
    if (declaredMultiAR !== false) return null;

    const unpickedAR: string[] = [];
    for (let i = 0; i < bindingsAR.length; i++) {
      const tx = bindingNormsAR[i];
      if (tx && !selectedTextsAR.has(tx)) unpickedAR.push(tx);
    }
    // Exactly one survivor, and every pick the server judged must be WRONG.
    // `null` (unjudged) is not wrong, so an unverified pick declines the
    // reveal rather than assuming it.
    if (unpickedAR.length !== 1) return null;
    for (const picked of selectedTextsAR) {
      if (
        authorizedOptionCorrectness(this.verdicts, this.quizService.quizId, 
          liveQAR?.questionText,
          picked
        ) !== false
      ) {
        return null;
      }
    }

    return {
      bindingsAR,
      bindingNormsAR,
      pristineCorrectTextsAR: new Set<string>(unpickedAR),
      isMultiModeAR,
      revealable: true
    };
  }

  /**
   * Reveal-state phase: stop the timer, open the next button + explanation,
   * and compute the correct/disabled/history index sets used to rebuild the
   * bindings. Extracted verbatim.
   */
  private enterAutoRevealState(
    comp: AnswerProcessingHost,
    index: number,
    qIdx: number,
    displayIdx: number,
    bindingsAR: any[],
    bindingNormsAR: string[],
    pristineCorrectTextsAR: Set<string>,
    isMultiModeAR = false
  ): {
    correctIdxsAR: number[];
    correctSetAR: Set<number>;
    historySetAR: Set<number>;
  } {
    try {
      this.timerService.stopTimer?.(undefined, {
        force: true,
        bypassAntiThrash: true
      });
    } catch {}
    this.nextButtonStateService.setNextButtonState(true);
    this.selectionMessageService.forceNextButtonMessage(qIdx);
    this.explanationTextService.fetBypassForQuestion.set(displayIdx, true);
    // INTENTIONALLY records NO answer state (not questionResolved, not
    // completion, not the legacy union) — see comment in
    // sibling autoreveal block (~line 711). Used as the navigation-clear
    // gate, so setting it on autoreveal-fired (user picked wrong) made
    // Q2 retain green correct-option highlight on 2nd visit.

    // Unlock the explanation BEFORE setting new FET — without this,
    // a previous question's lockExplanation() would silently swallow
    // setExplanationText() calls and the FET would never display.
    this.explanationTextService._fetLocked = false;
    this.explanationTextService.unlockExplanation();
    // Emit early so the explanation panel becomes visible before we
    // resolve and write the text (mirrors processMultiAnswerClick's
    // all-correct-selected path at line 246).
    comp.showExplanationChange.emit(true);

    // Highlight the canonical correct option(s) + disable everything else.
    const correctIdxsAR: number[] = [];
    for (let bi = 0; bi < bindingsAR.length; bi++) {
      const tx = bindingNormsAR[bi];
      if (tx && pristineCorrectTextsAR.has(tx)) correctIdxsAR.push(bi);
    }

    if (!comp.disabledOptionsPerQuestion.has(qIdx)) {
      comp.disabledOptionsPerQuestion.set(qIdx, new Set<number>());
    }
    const disabledSetAR = comp.disabledOptionsPerQuestion.get(qIdx)!;
    const correctSetAR = new Set(correctIdxsAR);

    const durableClicksAR = comp._multiSelectByQuestion?.get(qIdx);
    const historySetAR = new Set<number>(durableClicksAR ?? []);
    historySetAR.add(index);

    disabledSetAR.clear();
    for (let i = 0; i < bindingsAR.length; i++) {
      // The disabled set must agree with the bindings the caller is about to
      // build, or the gray rule and the color disagree on the same option.
      //   single-answer -> the reveal stays live, everything else locks
      //   multi-answer  -> the user's own picks stay live, everything else
      //                    locks (including a correct option they never found)
      const staysLive = isMultiModeAR
        ? historySetAR.has(i)
        : correctSetAR.has(i);
      if (!staysLive) disabledSetAR.add(i);
    }

    return { correctIdxsAR, correctSetAR, historySetAR };
  }

  /**
   * Rebuild bindings for auto-reveal: highlight the canonical correct option(s)
   * (_autoRevealedCorrect + correct-option class), keep the clicked option
   * selected, and disable the rest. Synchronous. Extracted verbatim.
   *
   * MULTI-ANSWER TAKES A DIFFERENT SHAPE — see applyMultiAnswerLockBindings.
   */
  private applyAutoRevealBindings(
    comp: AnswerProcessingHost,
    bindingsAR: any[],
    correctSetAR: Set<number>,
    historySetAR: Set<number>,
    index: number,
    isMultiModeAR = false
  ): void {
    if (isMultiModeAR) {
      this.applyMultiAnswerLockBindings(
        comp,
        bindingsAR,
        correctSetAR,
        historySetAR,
        index
      );
      return;
    }

    comp.optionBindings.set(
      bindingsAR.map((ob: any, bi: number) => {
        const isCorrectBinding = correctSetAR.has(bi);
        const isClicked = bi === index;
        const wasPreviouslyClicked =
          historySetAR.has(bi) && !isClicked && !isCorrectBinding;
        return {
          ...ob,
          disabled: !isCorrectBinding && !isClicked,
          isSelected: isClicked,
          isCorrect: isCorrectBinding,
          _autoRevealedCorrect: isCorrectBinding,
          option: ob?.option
            ? {
                ...ob.option,
                selected: isClicked,
                highlight:
                  isClicked || wasPreviouslyClicked || isCorrectBinding,
                showIcon: isClicked || wasPreviouslyClicked || isCorrectBinding,
                active: isCorrectBinding,
                _autoRevealedCorrect: isCorrectBinding
              }
            : ob?.option,
          cssClasses: {
            ...(ob?.cssClasses || {}),
            'correct-option': isCorrectBinding,
            'incorrect-option':
              !isCorrectBinding && (isClicked || wasPreviouslyClicked)
          }
        };
      })
    );
  }

  /**
   * End state for a MULTI-ANSWER question whose last incorrect option was just
   * clicked. The rule, per the app owner:
   *
   *   the user's correct picks   -> GREEN
   *   the user's incorrect picks -> RED
   *   everything unselected      -> DARK GRAY (locked)
   *
   * Two things separate this from the single-answer reveal above.
   *
   * NO REVEAL. A correct option the user never selected stays gray. The
   * single-answer path reveals because there is nothing left to find — every
   * other option has been eliminated. On a multi-answer question the user
   * simply did not find that answer, and handing it over as green both gives
   * away an answer they did not earn and disagrees with the FET's own count.
   *
   * SELECTIONS SURVIVE. The single-answer rebuild sets `isSelected: isClicked`,
   * which is right when a click REPLACES the previous pick and wrong here: it
   * deselected the user's earlier correct picks, the selection re-published as
   * just the clicked option, and the verdict for those picks was dropped. With
   * no authorized verdict left, `option-item.getOptionClasses` fell through to
   * `incorrect-option` and painted them RED — over the green background this
   * method had just set, because `.incorrect-option` carries `!important`.
   * That is the Directives Q8 report: pick two correct, then the one wrong
   * option, and all three go red while the untouched third correct one goes
   * green.
   *
   * ── REACHABILITY, once the caller gates on authorized completion ──
   *
   * The caller now refuses to run this until the verdict says the correct set
   * is complete. Its own trigger already requires every INCORRECT option to be
   * selected, so the two conditions together mean every option is selected —
   * and the grey-leftover branch below cannot fire, because a leftover could
   * only ever be an unpicked CORRECT option. What survives is the green/red
   * paint of the user's own picks.
   *
   * Unselected WRONG options still grey out on completion; that comes from
   * `option-item.isDisabled()` re-deriving the lock from completion state, not
   * from here, and is the case the CONTROL e2e covers.
   */
  private applyMultiAnswerLockBindings(
    comp: AnswerProcessingHost,
    bindingsAR: any[],
    correctSetAR: Set<number>,
    historySetAR: Set<number>,
    index: number
  ): void {
    comp.optionBindings.set(
      bindingsAR.map((ob: any, bi: number) => {
        const isCorrectBinding = correctSetAR.has(bi);
        // Every option the user has clicked on this question, this visit —
        // historySetAR already carries the durable click set plus `index`.
        const wasPicked = historySetAR.has(bi) || bi === index;

        const green = wasPicked && isCorrectBinding;
        const red = wasPicked && !isCorrectBinding;

        return {
          ...ob,
          // Unselected options lock out; the user's own picks keep their state.
          disabled: !wasPicked,
          // `disabled` alone does not grey an option: option-item.isDisabled()
          // re-derives locking from completion state, and this question is NOT
          // complete (a correct answer went unfound), so it would answer false
          // and the option would render live and white. This flag is the lock
          // itself, cleared on navigation alongside _autoRevealedCorrect.
          _autoRevealLocked: !wasPicked,
          isSelected: wasPicked,
          // Correctness is disclosed ONLY for options the user actually picked.
          // An untouched option keeps whatever the verdict had authorized (which
          // is nothing, mid-question) rather than being told it is wrong.
          isCorrect: wasPicked ? isCorrectBinding : (ob?.isCorrect ?? null),
          _autoRevealedCorrect: green,
          option: ob?.option
            ? {
                ...ob.option,
                selected: wasPicked,
                highlight: wasPicked,
                showIcon: wasPicked,
                active: wasPicked,
                _autoRevealedCorrect: green
              }
            : ob?.option,
          cssClasses: {
            ...(ob?.cssClasses || {}),
            'correct-option': green,
            'incorrect-option': red
          }
        };
      })
    );
  }
}
