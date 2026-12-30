import { Service, inject } from '@angular/core';

import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import {
  displayIndexForQuestionText,
  questionTextForDisplayIndex
} from '@features/topic-quiz/session/services/verdict/authorized-correctness';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import type { QuestionCheckResult } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import { SoundPlayerService } from '@features/topic-quiz/session/services/sound/sound-player.service';
import { norm } from '@shared/utils/text-norm';
import { swallow } from '@shared/utils/error-logging';

import { QuestionResolutionStateService } from './question-resolution-state.service';
import { planVerdictCues } from './verdict-cue';

/**
 * What happens when a selection is handed to the correctness authority: the check itself, credit on arrival, multi-answer completion, and the verdict cue.
 *
 * Extracted from SelectedOptionService (which owns the selection state and calls this). This service depends only on QuizService, QuestionVerdictService,
 * QuestionResolutionStateService and SoundPlayerService, never back on SelectedOptionService, so there is no cycle. What was moved is unchanged: the 'user' versus
 * 'sync' rule (only a selection the player makes is audible; a restored or republished one is silent and recorded as heard), the run and question captured at
 * submission (`captureRun` / `stillCurrent`, so a late verdict never sounds on another question or run), credit on arrival, and the authorized
 * multi-completion marks.
 */
@Service()
export class SelectionVerdictCoordinator {
  private readonly quizService = inject(QuizService);
  private readonly verdicts = inject(QuestionVerdictService);
  private readonly sound = inject(SoundPlayerService);
  private readonly resolutionState = inject(QuestionResolutionStateService);

  retry(questionIndex: number): boolean {
    try {
      const quizId = this.quizService?.quizId;
      const questionText = questionTextForDisplayIndex(
        this.quizService,
        questionIndex
      );
      if (!quizId || !questionText) return false;
      const state = this.verdicts.verdictFor(quizId, questionText);
      if (state.phase !== 'error') return false;
      // The player pressed Retry: a live action, so its verdict is audible.
      this.submit(
        questionIndex,
        new Set(state.selectedOptionTexts),
        true
      );
      return true;
    } catch (err: unknown) {
      swallow('selection-verdict.coordinator#retry', err);
      return false;
    }
  }

  /**
   * Hand the current selection to the correctness authority.
   *
   * This is the ONLY place a Topic Quiz selection is submitted for evaluation,
   * which matters for two reasons. Correctness queries — highlighting, the
   * timer-stop check — run during rendering and must stay side-effect free, so
   * the write has to live on the selection path rather than inside a predicate.
   * And when Stage 10 makes evaluation asynchronous, this is the single point
   * that becomes a network call.
   *
   * Identity is (quizId, exact questionText) with options addressed by text —
   * never an id or an index.
   *
   * `norm()` above is trim + lowercase; the verdict service canonicalizes with
   * NFC + trim + collapse-whitespace + lowercase, so it accepts these strings
   * unchanged. (The bank contains no field with internal double spaces, so the
   * one difference between the two never arises in practice.)
   */
  submit(
    questionIndex: number,
    texts: ReadonlySet<string>,
    audible: boolean
  ): void {
    try {
      const quizId = this.quizService?.quizId;
      // IDENTITY COMES FROM THE DISPLAY ORDER.
      //
      // `questionIndex` is a DISPLAY position — both callers derive it from the
      // question the user is looking at (`getActiveQuestionIndex()` in the
      // shared-option component, `ctx.qIdx` in the click path). This used to
      // index `questionsSig()`, which is assigned the shuffled array on some
      // setup paths and the canonical array on others, so under shuffle it
      // could still hold canonical order when the first answer was submitted.
      //
      // The consequence was not a cosmetic mislabel: the user's selected option
      // texts were POSTed to /check under a DIFFERENT question's identity, with
      // a receipt bound to that other question. The server then judged the
      // wrong question, one question was submitted twice and another never
      // reached authorization at all. Measured on the dependency-injection quiz
      // under shuffle: 7 answered questions produced only 6 unique identities.
      //
      // `questionTextForDisplayIndex` is the same resolver every other
      // authorized consumer already uses, so identity is derived in exactly one
      // place rather than re-implemented here.
      const questionText = questionTextForDisplayIndex(
        this.quizService,
        questionIndex
      );
      if (!quizId || !questionText) return;

      // Fire and forget: the verdict lands in the service's own state, which
      // consumers read. Errors are swallowed deliberately — a failed check must
      // leave the LAST CONFIRMED verdict in place rather than clearing it, and
      // the service already records an `error` phase for callers that care.
      // The cue belongs to THIS question in THIS run — captured now, at submission, not when the response lands.
      const sameRun = this.sound.captureRun();
      this.verdicts.checkAnswer(quizId, questionText, [...texts]).subscribe({
        next: (result) => {
          // CREDIT ON ARRIVAL. Click-time scoring cannot decide a
          // multi-answer question under the API adapter — the check is still
          // in flight — so it defers and the point is applied here, where the
          // authorized verdict actually lands.
          //
          // This subscription is used rather than an Angular effect because
          // it provably runs: an effect in QuizScoringService was tried and
          // silently never scheduled in this zoneless app.
          //
          // Only resolved-CORRECT credits: `resolved` alone is not enough
          // (a single-answer question resolves on a wrong click too), and
          // the credit itself is idempotent per question.
          if (result?.status === 'resolved' && result.correct === true) {
            this.quizService?.scoringService?.creditResolvedQuestion(
              quizId,
              questionText
            );
          }

          this.applyAuthorizedMultiCompletion(questionText, texts, result);

          // The cue the click deliberately did not play.
          this.playCues(
            quizId,
            questionText,
            questionIndex,
            sameRun,
            audible
          );
        },
        error: () => {
          /* last confirmed state is retained */
        }
      });
    } catch (err: unknown) {
      swallow('selection-verdict.coordinator#submit', err);
    }
  }

  /**
   * Play the correct/incorrect cue for selections the verdict just authorized.
   *
   * ── The contract (S5-pre) ──────────────────────────────────────────
   *
   *   click            correctness unknown, visual neutral, NO sound
   *   verdict arrives  each selected option that the server judged gets its
   *                    cue, once
   *
   * The cue therefore says exactly what the paint says, at the same moment.
   * It used to play on the click from `option.correct`, which is a claim the
   * client is no longer entitled to make.
   *
   * `selectedVerdicts` only ever describes options the player actually
   * submitted, so nothing here reveals an answer they have not earned. An
   * option missing from the map is UNKNOWN and stays silent — it is never
   * sounded as incorrect.
   */
  private playCues(
    quizId: string,
    questionText: string,
    clickedIndex: number,
    sameRun: () => boolean,
    audible: boolean
  ): void {
    try {
      const state = this.verdicts.verdictFor(quizId, questionText);
      // `checking` carries no judgement yet; only sound what was judged.
      if (state.phase === 'idle' || state.phase === 'checking') return;

      const plan = planVerdictCues(quizId, questionText, state.selectedVerdicts, audible);

      // A RESTORED or republished selection (a refresh, a revisit's first-visit picks) is not a new answer. Its verdict is needed
      // for painting and was requested, but the cue stays silent, and its keys are recorded as already heard so that a later LIVE
      // pick on the same question (a multi-answer question restored half-answered) sounds only the NEW pick, never the old ones.
      for (const key of plan.heard) this.sound.markVerdictHeard(key);

      // The cue is only valid while the question it was submitted for is on screen, in the run it was submitted in.
      // The index is the one captured at SUBMISSION (`clickedIndex`): reading it here, at arrival, made a late verdict
      // for Q1 look current once the user had moved to Q2 and sound on the wrong question. The same check also drops a
      // cue that had to wait for the lazily loaded audio layer.
      const stillCurrent = (): boolean =>
        sameRun() &&
        this.quizService?.quizId === quizId &&
        this.quizService?.currentQuestionIndex === clickedIndex;
      for (const cue of plan.play) {
        this.sound.playAuthorizedVerdict(cue.key, cue.isCorrect, stillCurrent);
      }
    } catch (err: unknown) {
      swallow('selection-verdict.coordinator#playCues', err);
    }
  }

  /**
   * Multi-answer completion, established by the AUTHORIZED verdict.
   *
   * Completion used to be decided on the click, from a correct-option count
   * taken off the local bank. Under the API adapter the check is still in
   * flight at that moment, so that count was the only thing available — which
   * meant "this question is finished" was an answer-key claim, not an
   * authorized one.
   *
   * ── What counts as completion ──────────────────────────────────────
   *
   * `resolved` only. `incomplete` is explicitly not complete (the backend
   * returns no correct set at all for it), and `expired` is the timeout
   * lifecycle — a reveal the user did not earn by answering — so it must not
   * masquerade as completion here.
   *
   * ── How we know it is MULTI-answer ─────────────────────────────────
   *
   * From `correctOptionTexts.length > 1`, which is authorized terminal data,
   * NOT a bank scan. A single-answer question resolves too, and recording
   * multi-answer completion for it is exactly the category error the old
   * union made.
   *
   * ── Why the index is resolved by TEXT ──────────────────────────────
   *
   * These maps are keyed by DISPLAY index, which diverges from the canonical
   * index under shuffle (see resolveScoringContext, which self-heals the two
   * separately and warns that keying the perfect flags by the wrong one stops
   * the FET showing). This method only has the question's identity, so it
   * fingerprints the display order — position is derived, never assumed.
   */
  private applyAuthorizedMultiCompletion(
    questionText: string,
    submitted: ReadonlySet<string>,
    result: QuestionCheckResult | null | undefined
  ): void {
    try {
      if (result?.status !== 'resolved') return;

      const correctTexts = result.correctOptionTexts ?? [];
      if (correctTexts.length <= 1) return; // single-answer: not a multi fact

      const displayIdx = displayIndexForQuestionText(this.quizService, questionText);
      if (displayIdx < 0) return;

      const resolutionState = this.resolutionState;

      // Idempotent by construction: these are set-to-true writes on a keyed
      // map, so a replayed or duplicated terminal verdict writes the same
      // value and triggers no second transition.
      resolutionState.markMultiAnswerComplete(displayIdx);
      resolutionState.markQuestionResolved(displayIdx);

      // PERFECT is strictly stronger — completion AND nothing wrong picked.
      // Both halves come from authorized data: the revealed correct set, and
      // the user's own submitted selection.
      const correctSet = new Set(correctTexts.map((text) => norm(text)));
      const anyWrongPicked = [...submitted].some(
        (text) => !correctSet.has(norm(text))
      );
      if (!anyWrongPicked) resolutionState.markMultiAnswerPerfect(displayIdx);
    } catch (err: unknown) {
      swallow('selection-verdict.coordinator#applyAuthorizedMultiCompletion', err);
    }
  }
}
