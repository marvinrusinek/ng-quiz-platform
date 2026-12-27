import type { Option, SelectedOption } from '@shared/models';

import { restoreAnswersFor, shouldWipeCompletionOnRevisit } from './question-revisit';

const opt = (optionId: number, text: string, correct = false): Option =>
  ({ optionId, text, correct }) as Option;
const sel = (optionId: number, text: string): SelectedOption =>
  ({ optionId, text, selected: true }) as SelectedOption;

describe('shouldWipeCompletionOnRevisit', () => {
  const options = [opt(1, ' Alpha ', true), opt(2, 'Beta'), opt(3, 'Gamma', true)];

  it('keeps the state when every correct option was selected (extra wrong picks do not matter)', () => {
    expect(
      shouldWipeCompletionOnRevisit({
        selections: [sel(1, 'alpha'), sel(3, 'GAMMA'), sel(2, 'beta')],
        options,
        scored: false
      })
    ).toBe(false);
  });

  it('wipes when a correct option is missing and the question was not scored correct', () => {
    expect(
      shouldWipeCompletionOnRevisit({ selections: [sel(1, 'alpha')], options, scored: false })
    ).toBe(true);
  });

  it('trusts the durable scoring record when the selections were cleared', () => {
    expect(shouldWipeCompletionOnRevisit({ selections: [], options, scored: true })).toBe(false);
  });

  it('wipes when the question has no correct option to compare against', () => {
    expect(
      shouldWipeCompletionOnRevisit({
        selections: [sel(1, 'x')],
        options: [opt(1, 'x'), opt(2, 'y')],
        scored: false
      })
    ).toBe(true);
  });
});

describe('restoreAnswersFor', () => {
  const question = { options: [opt(1, 'One', true), opt(2, 'Two'), opt(3, ' Three ')] };

  it('returns nothing without saved selections or without a question', () => {
    expect(restoreAnswersFor(question, undefined)).toEqual([]);
    expect(restoreAnswersFor(question, [])).toEqual([]);
    expect(restoreAnswersFor(null, [sel(1, 'One')])).toEqual([]);
    expect(restoreAnswersFor({ options: undefined as unknown as Option[] }, [sel(1, 'One')])).toEqual([]);
  });

  it('re-hydrates the full option objects by id', () => {
    expect(restoreAnswersFor(question, [sel(2, 'whatever')])).toEqual([question.options[1]]);
  });

  it('falls back to a trimmed text match when the id no longer lines up', () => {
    expect(restoreAnswersFor(question, [sel(99, 'Three')])).toEqual([question.options[2]]);
  });
});
