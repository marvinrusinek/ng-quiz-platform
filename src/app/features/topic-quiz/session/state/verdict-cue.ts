import { norm } from '@shared/utils/text-norm';

/**
 * Pure planning of the verdict cues for ONE question: which keys sound and which are only recorded as already heard.
 *
 * The rule (the owner-verified sound contract):
 *   - only options the server JUDGED (a boolean verdict) take part; an unknown verdict stays out of both lists (never sounded as incorrect);
 *   - an AUDIBLE submission (a selection the player just made, or Retry) plays each judged option's cue;
 *   - a SILENT one (a restored or republished selection: a refresh, a revisit's first-visit picks) plays nothing and records each key as heard, so a later
 *     live pick on the same question sounds only the new pick.
 */

/** The identity of one option's cue within a quiz and question: quiz id, normalized question text, normalized option text. */
export function verdictCueKey(quizId: string, questionText: string, optionText: string): string {
  return `${quizId}::${norm(questionText)}::${norm(optionText)}`;
}

export interface VerdictCuePlan {
  /** Keys to record as already heard (silent submissions). */
  heard: string[];
  /** Cues to play (audible submissions), in the order the verdicts were judged. */
  play: Array<{ key: string; isCorrect: boolean }>;
}

export function planVerdictCues(
  quizId: string,
  questionText: string,
  selectedVerdicts: ReadonlyMap<string, unknown> | undefined,
  audible: boolean
): VerdictCuePlan {
  const plan: VerdictCuePlan = { heard: [], play: [] };
  for (const [text, isCorrect] of selectedVerdicts ?? []) {
    if (typeof isCorrect !== 'boolean') continue; // unknown stays silent and unrecorded
    const key = verdictCueKey(quizId, questionText, text);
    if (audible) plan.play.push({ key, isCorrect });
    else plan.heard.push(key);
  }
  return plan;
}
