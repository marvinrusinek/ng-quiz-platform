import { planVerdictCues, verdictCueKey } from './verdict-cue';

describe('verdictCueKey', () => {
  it('quiz id, normalized question text, normalized option text (trim + lowercase)', () => {
    expect(verdictCueKey('quiz-a', '  What IS This? ', ' Alpha ')).toBe('quiz-a::what is this?::alpha');
  });
});

describe('planVerdictCues (the owner-verified sound contract, as a pure function)', () => {
  const verdicts = new Map<string, unknown>([
    ['Alpha', true],
    ['Beta', false],
    ['Gamma', undefined], // unknown: never judged
    ['Delta', 'maybe'] // not a boolean: never judged
  ]);

  it('AUDIBLE (a selection the player just made, or Retry): every judged option plays, in judged order; unknown ones are skipped; nothing is only recorded', () => {
    expect(planVerdictCues('q', 'Question', verdicts, true)).toEqual({
      heard: [],
      play: [
        { key: 'q::question::alpha', isCorrect: true },
        { key: 'q::question::beta', isCorrect: false }
      ]
    });
  });

  it('SILENT (a restored or republished selection): nothing plays and every judged key is recorded as heard', () => {
    expect(planVerdictCues('q', 'Question', verdicts, false)).toEqual({
      heard: ['q::question::alpha', 'q::question::beta'],
      play: []
    });
  });

  it('no verdicts: an empty plan either way', () => {
    expect(planVerdictCues('q', 'Question', undefined, true)).toEqual({ heard: [], play: [] });
    expect(planVerdictCues('q', 'Question', new Map(), false)).toEqual({ heard: [], play: [] });
  });
});
