import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { displayIndexForQuestionText } from '@features/topic-quiz/session/services/verdict/authorized-correctness';

/**
 * SelectionVerdictCoordinator is called BY SelectedOptionService and must never depend back on it (no cycle). Its behaviour is characterized through the owner in
 * selectedoption.characterization.spec.ts and, directly, in selectedoption-verdict-sound.spec.ts and multi-completion-arrival.spec.ts.
 */
describe('SelectionVerdictCoordinator dependencies', () => {
  const source = readFileSync(join(__dirname, 'selection-verdict.coordinator.ts'), 'utf8');
  const imports = source.split('\n').filter((l) => /^\s*(import|\} from)/.test(l)).join('\n');

  it('never imports, injects or types SelectedOptionService', () => {
    expect(imports).not.toMatch(/selectedoption\.service/);
    expect(source).not.toMatch(/inject\(\s*SelectedOptionService/);
    expect(source).not.toMatch(/:\s*SelectedOptionService\b/);
  });

  it('depends only on QuizService, the verdict service, the sound player and the resolution state', () => {
    const injected = [...source.matchAll(/inject\((\w+)\)/g)].map((m) => m[1]).sort();
    expect(injected).toEqual(['QuestionResolutionStateService', 'QuestionVerdictService', 'QuizService', 'SoundPlayerService']);
  });
});

describe('displayIndexForQuestionText (the inverse of questionTextForDisplayIndex)', () => {
  const quiz = (display: string[] | null, canonical: string[]): any => ({
    getQuestionsInDisplayOrder: display ? () => display.map((questionText) => ({ questionText })) : undefined,
    questions: canonical.map((questionText) => ({ questionText }))
  });

  it('finds the display position by normalized text (shuffle-safe: display order wins over canonical)', () => {
    expect(displayIndexForQuestionText(quiz(['Two', 'One'], ['One', 'Two']), ' ONE ')).toBe(1);
  });

  it('falls back to the canonical list when no display order is exposed, and is -1 when absent or empty', () => {
    expect(displayIndexForQuestionText(quiz(null, ['One', 'Two']), 'two')).toBe(1);
    expect(displayIndexForQuestionText(quiz(['A'], ['A']), 'missing')).toBe(-1);
    expect(displayIndexForQuestionText(quiz(['A'], ['A']), '   ')).toBe(-1);
  });
});
