/**
 * ONE coordinated screen-reader announcement per answer outcome.
 *
 * Previously three independent `aria-live="polite"` regions each
 * self-announced on the same click — the question/FET heading, the
 * selection-message guidance, and this persistent feedback announcer — which
 * a live MutationObserver diagnostic confirmed mutate within the same
 * synchronous tick. Multiple simultaneously-mutating polite regions are not
 * reliably queued by every assistive technology. This function composes the
 * single utterance the persistent announcer now carries for every answer
 * outcome; the heading and selection-message region keep their VISIBLE
 * content and remain reachable by normal reading, but no longer
 * independently self-announce for these events (see
 * AnswerAnnouncementCoordinatorService for the wiring).
 */

const SELECT_MORE_PATTERN = /select\s+\d+\s+more\s+correct\s+answers?\b/i;

/** The remaining-selection sentence inside the PARTIAL feedback text ("Please select 2 more correct answers."). */
const FEEDBACK_REMAINING_SENTENCE = /\s*please\s+select\s+\d+\s+more\s+correct\s+answers?\s*\.?/i;

/** The completion guidance: "Please click the Next button to continue." / "Please click the Show Results button." */
const ADVANCE_GUIDANCE_PATTERN = /click the (?:next|show results) button/i;

/** True for the completion guidance (Next / Show Results): the question is correctly completed. */
export function isAdvanceGuidance(guidance: string): boolean {
  return ADVANCE_GUIDANCE_PATTERN.test(guidance);
}

/**
 * Strips the handful of inline tags the heading's own sanitizer allows
 * through (<code>/<strong>/<span>/<em>) and decodes basic entities, for a
 * PLAIN-TEXT live-region announcement. The visible heading keeps its real
 * markup; this is only for what gets spoken.
 */
export function htmlToAnnouncementText(html: string): string {
  return (
    html
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/\s+/g, ' ')
      // A closing tag directly before punctuation (e.g. "</strong>.") leaves
      // "word .", an awkward pause for speech — collapse that one space.
      .replace(/\s+([.,!?;:])/g, '$1')
      .trim()
  );
}

export interface AnswerAnnouncementInputs {
  /** The per-click feedback verdict text (FeedbackComponent's displayMessage). */
  feedbackText: string;
  /** The AUTHORIZED correct/incorrect verdict for this click — never 'checking'. */
  isCorrect: boolean;
  /** Does the heading's own shouldShowFet() say the explanation is due RIGHT NOW? */
  fetDue: boolean;
  /** Raw (possibly HTML) explanation text; '' when not available. */
  fetText: string;
  /** The CURRENT selection-message guidance text (plain). */
  progressGuidance: string;
  /**
   * The quiz progress percentage as it is displayed right now (0 to 100). Spoken once per RESOLVED question, with the completed answer
   * (and, separately, with a timer expiry); never with incorrect or partial feedback. Absent / not a number means it is not spoken.
   */
  progressPercent?: number | null;
}

/**
 * Decide the one composed utterance for an answer outcome:
 *
 *  - Incorrect: feedback alone. The guidance for a wrong pick ("Please select
 *    the correct answer to continue.") is unchanged boilerplate, not new
 *    information, so it is not repeated, and the progress is not spoken (it
 *    belongs to a RESOLVED question).
 *  - Correct, not yet complete (multi-answer in progress): feedback, then the
 *    CURRENT "Select N more..." guidance — genuinely useful, changing
 *    information. No progress.
 *  - Correct AND complete (single-answer correct, multi-answer just
 *    finished, or a genuine timer expiry — all of which set fetDue): brief
 *    feedback, then the explanation, THEN the displayed progress ("10%
 *    complete."; "100% complete." on the final question), THEN the visible
 *    completion guidance ("Please click the Next button to continue." /
 *    "Please click the Show Results button."), as ONE message. The automatic focus hand-off
 *    lands on the Next button right after, and the guidance line is a
 *    plain, non-live, non-focusable element, so without this Narrator went
 *    from the explanation straight to the button name and the visible
 *    guidance was never spoken.
 */
export function composeAnswerAnnouncement(i: AnswerAnnouncementInputs): string {
  const feedback = i.feedbackText.trim();
  if (!feedback) return '';
  const progressSentence = progressPhrase(i.progressPercent);
  // Incorrect: feedback only.
  if (!i.isCorrect) return feedback;
  const guidance = i.progressGuidance.trim();
  // Only the COMPLETION guidance is appended after the explanation; a stale "Select N more…" or any other line is never spoken there.
  const completed = !!guidance && ADVANCE_GUIDANCE_PATTERN.test(guidance);
  // Completed (the question is resolved): the displayed progress, once, between the explanation and the guidance ("100% complete." is just
  // the actual value on the final question): "…explanation. 10% complete. Please click the Next button to continue."
  const completion = completed ? `${progressSentence} ${guidance}` : '';
  if (i.fetDue && i.fetText.trim()) {
    return `${feedback} ${htmlToAnnouncementText(i.fetText)}${completion}`;
  }
  // Partial multi-answer: feedback, then what remains to select (no progress).
  if (SELECT_MORE_PATTERN.test(i.progressGuidance)) {
    // The partial feedback ("That's correct! Please select 2 more correct answers.") and the selection message ("Select 2 more correct
    // answers to continue...") both state what remains. Say it once, as the guidance: keep only the verdict part of the feedback here.
    const verdict = feedback.replace(FEEDBACK_REMAINING_SENTENCE, '').trim() || feedback;
    return `${verdict} ${guidance}`;
  }
  return `${feedback}${completion}`;
}

/** "N% complete." with a leading space, from the displayed percentage; empty when there is no usable number. */
function progressPhrase(percent: number | null | undefined): string {
  return typeof percent === 'number' && Number.isFinite(percent) ? ` ${Math.round(percent)}% complete.` : '';
}

/**
 * The spoken text for a LIVE timer expiry: the explanation, the actual displayed progress, then the advancement guidance when that is
 * what the selection message currently says (Next / Show Results). Plain text; one message.
 */
export function composeTimeoutAnnouncement(i: {
  explanation: string;
  progressPercent?: number | null;
  progressGuidance?: string;
}): string {
  const explanation = i.explanation.trim();
  if (!explanation) return '';
  const guidance = (i.progressGuidance ?? '').trim();
  const advance = guidance && ADVANCE_GUIDANCE_PATTERN.test(guidance) ? ` ${guidance}` : '';
  return `${explanation}${progressPhrase(i.progressPercent)}${advance}`;
}
