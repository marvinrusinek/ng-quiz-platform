import { clearPersistedProgress, PROGRESS_STORAGE_KEYS, QuizProgress } from './quiz-progress';

describe('QuizProgress', () => {
  beforeEach(() => sessionStorage.clear());

  it('instances are independent and start empty', () => {
    const a = new QuizProgress();
    const b = new QuizProgress();
    a.add(1);
    a.percent.set(10);
    expect([b.size, b.percent()]).toEqual([0, 0]);
  });

  it('recompute reports false and changes nothing for an unknown total', () => {
    const p = new QuizProgress();
    p.add(0);
    expect(p.recompute(0)).toBe(false);
    expect(p.percent()).toBe(0);
    expect(p.recompute(4)).toBe(true);
    expect(p.percent()).toBe(25);
  });

  it('resetPercent keeps the set, clear empties both', () => {
    const p = new QuizProgress();
    p.add(2);
    p.percent.set(40);
    p.resetPercent();
    expect([p.size, p.percent()]).toEqual([1, 0]);
    p.percent.set(40);
    p.clear();
    expect([p.size, p.percent()]).toEqual([0, 0]);
  });

  it('persist writes the stable key names and clearPersistedProgress removes exactly them', () => {
    const p = new QuizProgress();
    p.add(3);
    p.recompute(10);
    p.persist('quiz-A');
    expect(PROGRESS_STORAGE_KEYS).toEqual({ percent: 'quizProgress', quizId: 'quizProgressQuizId', indices: 'answeredQuestionIndices' });
    expect(sessionStorage.getItem('quizProgress')).toBe('10');
    expect(sessionStorage.getItem('quizProgressQuizId')).toBe('quiz-A');
    expect(sessionStorage.getItem('answeredQuestionIndices')).toBe('[3]');
    sessionStorage.setItem('unrelated', 'keep');
    clearPersistedProgress();
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem('unrelated')).toBe('keep');
  });

  it('a session saved by the previous format restores unchanged', () => {
    sessionStorage.setItem('quizProgress', '60');
    sessionStorage.setItem('quizProgressQuizId', 'quiz-A');
    sessionStorage.setItem('answeredQuestionIndices', '[0,1,2,3,4,5]');
    const p = new QuizProgress();
    p.restoreSaved('quiz-A', false);
    expect([p.percent(), p.indices()]).toEqual([60, [0, 1, 2, 3, 4, 5]]);
  });

  it('addFromSelections tolerates null and non-array values', () => {
    const p = new QuizProgress();
    p.addFromSelections(null);
    p.addFromSelections(new Map<number, unknown>([[1, 'x'], [2, ['a']]]));
    expect(p.indices()).toEqual([2]);
  });
});

describe('QuizProgress.markAnswered / refresh', () => {
  beforeEach(() => sessionStorage.clear());

  it('the live index wins when valid; a negative, missing or NaN one falls back to the passed index', () => {
    const p = new QuizProgress();
    p.markAnswered(2, 6, () => null);
    p.markAnswered(3, -1, () => null);
    p.markAnswered(4, undefined, () => null);
    p.markAnswered(5, NaN, () => null);
    expect(p.indices()).toEqual([6, 3, 4, 5]);
  });

  it('a negative passed index with no live index adds nothing', () => {
    const p = new QuizProgress();
    p.markAnswered(-1, undefined, () => null);
    expect(p.size).toBe(0);
  });

  it('merges committed selections and swallows a throwing selection source', () => {
    const p = new QuizProgress();
    p.markAnswered(0, 0, () => new Map<number, unknown>([[1, ['a']], [2, []]]));
    expect(p.indices()).toEqual([0, 1]);
    expect(() =>
      p.markAnswered(3, 3, () => {
        throw new Error('boom');
      })
    ).not.toThrow();
    expect(p.indices()).toEqual([0, 1, 3]);
  });

  it('refresh persists only when the total is known', () => {
    const p = new QuizProgress();
    p.add(0);
    expect(p.refresh(0, 'quiz-A')).toBe(false);
    expect(sessionStorage.getItem('quizProgress')).toBeNull();
    expect(p.refresh(4, 'quiz-A')).toBe(true);
    expect(sessionStorage.getItem('quizProgress')).toBe('25');
  });
});
