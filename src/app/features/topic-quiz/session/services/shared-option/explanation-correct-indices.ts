import type { Option, QuizQuestion } from '@shared/models';

import { norm } from '@shared/utils/text-norm';

/** Text as the explanation code compares it: tags and non-breaking spaces removed, trimmed, lower-cased, whitespace collapsed. */
export function normalizeExplanationText(value: unknown): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\u00A0/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * The 1-based numbers of the correct options AS DISPLAYED (so shuffle numbers what is on screen), for the "Option 1 is correct because ..." prefix.
 *
 * AUTHORIZED IDENTITY FIRST: once the verdict is terminal it discloses `correctOptionTexts`; those are matched against the displayed options (the same helper and rule the
 * formatter uses). Only while nothing is authorized does it fall back to the canonical question's local key (`answer` or `correct` flags), which API-sourced questions do
 * not carry: with both empty every option scores false and the prefix loses its numbers. Moved out of SharedOptionExplanationService unchanged.
 */
export function correctOptionIndices(displayOptions: Option[], authQ: QuizQuestion, authorizedTexts: ReadonlySet<string> | null | undefined): number[] {
  // Sets of correct identifiers from the canonical question (the local key)
  const correctIds = new Set<number>();
  const correctTexts = new Set<string>();

  if (Array.isArray(authQ.answer)) {
    for (const a of authQ.answer) {
      if (!a) continue;
      const id = Number(a.optionId);
      if (!isNaN(id)) correctIds.add(id);
      const t = normalizeExplanationText(a.text);
      if (t) correctTexts.add(t);
    }
  }
  if (correctIds.size === 0 && Array.isArray(authQ.options)) {
    for (const o of authQ.options) {
      if (!o || !o.correct) continue;
      const id = Number(o.optionId);
      if (!isNaN(id)) correctIds.add(id);
      const t = normalizeExplanationText(o.text);
      if (t) correctTexts.add(t);
    }
  }

  return displayOptions
    .map((opt, i) => {
      const text = normalizeExplanationText(opt.text);

      if (authorizedTexts && authorizedTexts.size > 0) {
        return authorizedTexts.has(norm(opt.text)) ? i + 1 : null;
      }

      const id = Number(opt.optionId);
      const isCorrect = (!isNaN(id) && correctIds.has(id)) || (text && correctTexts.has(text)) || !!opt.correct;
      return isCorrect ? i + 1 : null;
    })
    .filter((n): n is number => n !== null);
}
