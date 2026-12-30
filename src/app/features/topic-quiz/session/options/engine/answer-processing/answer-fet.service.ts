import { Service, inject } from '@angular/core';


import {
  SK_MULTI_PERFECT
} from '@shared/constants/session-keys';
import { writeSessionString } from '@shared/utils/session-storage';

import { ExplanationTextService } from '@features/topic-quiz/session/services/explanation/explanation-text.service';
import { NextButtonStateService } from '@features/topic-quiz/session/state/next-button-state.service';
import type { AnswerProcessingHost } from './answer-processing-host';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuestionResolutionStateService } from '@features/topic-quiz/session/state/question-resolution-state.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { SharedOptionExplanationService } from '@features/topic-quiz/session/services/shared-option/shared-option-explanation.service';
import { TimerService } from '@features/topic-quiz/session/services/timer/timer.service';

/** Delay before backup explanation emission after all correct answers are selected in multi-answer mode. */
const MULTI_ANSWER_BACKUP_FET_DELAY_MS = 50;

/**
 * Writes the explanation (FET) for a question that has just finished: stops the timer, opens the FET bypass, enables Next, marks the question perfect, resolves the explanation
 * text (multi-answer, single-answer or auto-reveal form) and pushes it through the explanation pipeline, with the component-path backup emit. Moved out of
 * SocAnswerProcessingService unchanged, so the FET timing (synchronous write, then the backup emit) is exactly what it was.
 */
@Service()
export class AnswerFetService {
  private explanationTextService = inject(ExplanationTextService);
  private nextButtonStateService = inject(NextButtonStateService);
  private quizService = inject(QuizService);
  private readonly resolutionState = inject(QuestionResolutionStateService);
  private quizStateService = inject(QuizStateService);
  private sharedOptionExplanationService = inject(
    SharedOptionExplanationService
  );
  private timerService = inject(TimerService);

  /**
   * Processes a multi-answer option click: updates disabled set, bindings,
   * feedback, selection message, and triggers FET when all correct are selected.
   */
  /**
   * Shared FET write for a resolved (correctly-answered) question: set the
   * active-index/latest fields, cache the formatted explanation, push it through
   * the explanation pipeline (display + lock), set the display state, and stamp
   * the H3 heading. Used by BOTH processMultiAnswerClick (all-correct) and
   * processSingleAnswerClick (correct) — the sequence was identical in both,
   * only the source variable names differed. displayIdx keys all the
   * display-pipeline calls. FET-pipeline code — keep byte-for-byte.
   */
  /**
   * Shared score + FET-gate prologue for a correctly-answered question: stop the
   * timer, open the FET bypass (display-index keyed — CQC/navigation read by
   * display index), score (qIdx is canonical; scoreDirectly maps shuffle
   * internally; isMulti distinguishes the two callers), enable Next, and run the
   * post-score tail. Used by both process*AnswerClick correct paths.
   */
  /**
   * Multi-answer all-correct FET: score+open gates, resolve the explanation
   * (pristine question by text, else live question), format it as the
   * multi-answer "Options X and Y..." form via writeResolvedFet, and schedule a
   * component-path backup emit. Extracted verbatim from processMultiAnswerClick.
   */
  emitMultiAnswerFetOnAllCorrect(
    comp: AnswerProcessingHost,
    qIdx: number,
    displayIdx: number,
    effectiveCorrectIndices: number[],
    isShuffled: boolean
  ): void {
    this.scoreAndOpenFet(comp, qIdx, displayIdx, true);

    // Resolve the explanation text from the live question objects and write it directly.
    // (A pristine-bank lookup used to run first; the bank is never loaded, so it always came back empty.)
    let fetText = '';
    try {
      const liveQ =
        comp.currentQuestion() ??
        comp.getQuestionAtDisplayIndex?.(displayIdx) ??
        this.quizService?.getQuestionsInDisplayOrder?.()?.[displayIdx];
      fetText = (liveQ?.explanation ?? '').trim();
    } catch (err: unknown) {
      console.error('processMultiAnswerClick FET-text resolution failed:', err);
    }

    if (fetText) {
      // Format as "Options X and Y are correct because ..." using 1-based
      // option numbers (matches the multi-answer FET formatter elsewhere).
      let formattedFET = fetText;
      try {
        const oneBasedIndices = effectiveCorrectIndices
          .map((ci: number) => ci + 1)
          .filter((n: number) => Number.isFinite(n) && n > 0);
        const qForFormat =
          comp.currentQuestion() ??
          comp.getQuestionAtDisplayIndex?.(displayIdx) ??
          this.quizService?.getQuestionsInDisplayOrder?.()?.[displayIdx] ??
          this.quizService?.questions?.[qIdx];
        if (qForFormat && oneBasedIndices.length > 0) {
          formattedFET = this.explanationTextService.formatExplanation(
            qForFormat,
            oneBasedIndices,
            fetText
          );
        }
      } catch (err: unknown) {
        console.error('processMultiAnswerClick FET formatting failed:', err);
      }

      const qForStore =
        comp.currentQuestion() ??
        comp.getQuestionAtDisplayIndex?.(displayIdx) ??
        this.quizService?.getQuestionsInDisplayOrder?.()?.[displayIdx];
      this.writeResolvedFet(displayIdx, formattedFET, qForStore);
    }

    // Also try the component path as backup
    setTimeout(() => {
      try {
        comp.emitExplanation(displayIdx, true);
      } catch {
        /* ignore */
      }
    }, MULTI_ANSWER_BACKUP_FET_DELAY_MS);
  }

  /**
   * Single-answer FET emit: synchronous write of the resolved explanation
   * (via writeResolvedFet) plus a backup emit through the shared-option
   * explanation service (falling back to the component path). Extracted verbatim.
   */
  emitSingleAnswerFet(
    comp: AnswerProcessingHost,
    displayIdx: number,
    singleFetQuestion: any
  ): void {
    // Synchronous FET write
    try {
      const singleFetCtxSync = {
        resolvedIndex: displayIdx,
        question: singleFetQuestion,
        currentQuestion: comp.currentQuestion(),
        quizId: comp.quizId?.() ?? comp.quizId ?? '',
        optionBindings: comp.optionBindings() ?? [],
        optionsToDisplay: comp.optionsToDisplay ?? [],
        isMultiMode: false
      };
      const fetText =
        this.sharedOptionExplanationService
          .resolveExplanationText(singleFetCtxSync as any)
          ?.trim() ||
        singleFetQuestion?.explanation ||
        '';
      if (fetText) {
        // Shared FET write (same sequence as the multi-answer path).
        this.writeResolvedFet(displayIdx, fetText, singleFetQuestion);
      }
    } catch (err: unknown) {
      console.error('processSingleAnswerClick FET-sync write failed:', err);
    }

    const singleFetCtx = {
      resolvedIndex: displayIdx,
      question: singleFetQuestion,
      currentQuestion: comp.currentQuestion(),
      quizId: comp.quizId?.() ?? comp.quizId ?? '',
      optionBindings: comp.optionBindings() ?? [],
      optionsToDisplay: comp.optionsToDisplay ?? [],
      isMultiMode: false
    };
    setTimeout(() => {
      try {
        this.sharedOptionExplanationService.emitExplanation(
          singleFetCtx as any,
          true
        );
      } catch (err: unknown) {
        console.error(
          'SocAnswerProcessingService.processSingleAnswerClick FET-backup emission failed:',
          err
        );
        comp.emitExplanation(displayIdx, true);
      }
    }, 0);
  }

  scoreAndOpenFet(
    comp: AnswerProcessingHost,
    qIdx: number,
    displayIdx: number,
    isMulti: boolean
  ): void {
    try {
      this.timerService.stopTimer?.(undefined, {
        force: true,
        bypassAntiThrash: true
      });
    } catch {}
    this.explanationTextService.fetBypassForQuestion.set(displayIdx, true);
    // NO SCORE HERE. The caller decided "all correct" from the local answer
    // key; credit is applied by creditResolvedQuestion on authorized verdict
    // arrival. Everything else in this method — stopping the timer, the FET
    // bypass, the Next button — follows from the user having finished
    // interacting, not from whether they were right.
    this.nextButtonStateService.setNextButtonState(true);
    this.markPerfectAndUnlockFet(comp, displayIdx, isMulti);
  }

  /**
   * Shared post-score tail: mark the question perfect (display-index keyed +
   * sessionStorage), clear the FET lock and unlock the explanation, then emit
   * the show-explanation change. Identical in both process*AnswerClick paths.
   */
  private markPerfectAndUnlockFet(
    comp: AnswerProcessingHost,
    displayIdx: number,
    isMulti: boolean
  ): void {
    // On the MULTI path this is the all-correct branch, so it is completion.
    // On the SINGLE path it means "this one pick resolved correctly", which is
    // not a multi-answer fact at all and belongs to neither map — the legacy
    // union carries it until its readers are migrated.
    // NO COMPLETION HERE either — the multi path reaches this from the same
    // bank-derived click-time gate. Completion arrives with the verdict.
    //
    // RESOLVED either way: the user has answered, which needs no correctness.
    this.resolutionState.markQuestionResolved(displayIdx);
    writeSessionString(SK_MULTI_PERFECT + displayIdx, 'true');
    this.explanationTextService._fetLocked = false;
    this.explanationTextService.unlockExplanation();
    comp.showExplanationChange.emit(true);
  }

  writeResolvedFet(
    displayIdx: number,
    fetHtml: string,
    question: any
  ): void {
    this.explanationTextService._activeIndex = displayIdx;
    this.explanationTextService.latestExplanation = fetHtml;
    this.explanationTextService.latestExplanationIndex = displayIdx;
    this.explanationTextService.storeFormattedExplanation(
      displayIdx,
      fetHtml,
      question,
      question?.options ?? [],
      true
    );
    this.explanationTextService.setExplanationText(fetHtml, {
      force: true,
      context: `question:${displayIdx}`,
      index: displayIdx
    });
    this.explanationTextService.emitFormatted(displayIdx, fetHtml, {
      bypassGuard: true
    });
    this.explanationTextService.setShouldDisplayExplanation(true, {
      context: `question:${displayIdx}`,
      force: true
    } as any);
    this.explanationTextService.setIsExplanationTextDisplayed(true, {
      context: `question:${displayIdx}`,
      force: true
    } as any);
    this.explanationTextService.lockExplanation();
    this.quizStateService.setDisplayState({
      mode: 'explanation',
      answered: true
    });
    // Heading is rendered by the single-source headingHtml computed, which reads
    // the FET text stored above (storeFormattedExplanation/setExplanationText).
    // No direct setHtml needed.
  }

  /**
   * Resolve the auto-reveal FET text (via the shared-option explanation service,
   * falling back to the question's explanation), and for multi-answer format it
   * as the "Options X and Y..." form. Extracted verbatim.
   */
  resolveAutoRevealFetText(
    comp: AnswerProcessingHost,
    displayIdx: number,
    correctIdxsAR: number[],
    isMultiModeAR: boolean,
    fetQuestionAR: any
  ): string {
    const fetCtxAR = {
      resolvedIndex: displayIdx,
      question: fetQuestionAR,
      currentQuestion: comp.currentQuestion(),
      quizId: comp.quizId?.() ?? comp.quizId ?? '',
      optionBindings: comp.optionBindings() ?? [],
      optionsToDisplay: comp.optionsToDisplay ?? [],
      isMultiMode: isMultiModeAR
    };
    // `|| fetQuestionAR?.explanation` used to close this expression — the local
    // bank, reached whenever the resolver came back empty. The resolver is now
    // verdict-backed and empty MEANS unauthorized, so falling through to the
    // bundled text would have re-opened exactly the hole this migration closes.
    let fetTextAR = '';
    try {
      fetTextAR =
        this.sharedOptionExplanationService
          .resolveExplanationText(fetCtxAR as any)
          ?.trim() ?? '';
    } catch {
      /* ignore */
    }

    if (isMultiModeAR && fetTextAR) {
      try {
        const oneBasedIndices = correctIdxsAR
          .map((ci: number) => ci + 1)
          .filter((n: number) => Number.isFinite(n) && n > 0);
        if (fetQuestionAR && oneBasedIndices.length > 0) {
          fetTextAR = this.explanationTextService.formatExplanation(
            fetQuestionAR,
            oneBasedIndices,
            fetTextAR
          );
        }
      } catch (err: unknown) {
        console.error(
          'triggerAllIncorrectsExhausted FET formatting failed:',
          err
        );
      }
    }
    return fetTextAR;
  }
}
