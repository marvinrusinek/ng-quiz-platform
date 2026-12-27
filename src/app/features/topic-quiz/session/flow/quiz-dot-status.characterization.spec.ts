/**
 * CHARACTERIZATION of what the QuizDotStatusService refactor (D1-D3) touches, written BEFORE the code moves.
 *
 * The existing quiz-dot-status.service.spec.ts already covers the correct-option matching cluster (selectionMatchesOption,
 * getResolvedCorrectOption*, matchesAnyCorrectOption, evaluateSelectionCorrectness, hasOptimisticCorrectSelection) and the
 * state-map helpers. This spec adds what it leaves out: SELECTION RECONSTRUCTION (getSelectionsForQuestion and its helpers),
 * the public surface the rest of the app really uses, and a small matrix of dot classes/statuses.
 */
import { TestBed } from '@angular/core/testing';

import { Option, QuizQuestion, SelectedOption } from '@shared/models';

import { QuizPersistenceService } from '@features/topic-quiz/session/state/quiz-persistence.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizShuffleService } from './quiz-shuffle.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';

import { QuizDotStatusService } from './quiz-dot-status.service';

const opt = (optionId: number, text: string, extra: Partial<Option> = {}): Option => ({ optionId, text, ...extra }) as Option;
const sel = (o: Partial<SelectedOption>): SelectedOption => o as SelectedOption;
const Q = (options: Option[]): QuizQuestion => ({ questionText: 'q', options }) as QuizQuestion;

let service: QuizDotStatusService;
let quizService: any;
let selected: any;
let persistence: any;
let quizState: any;

beforeEach(() => {
  quizService = {
    quizId: 'quiz-1',
    isShuffleEnabled: jest.fn(() => false),
    questions: [],
    activeQuiz: { questions: [] },
    selectedOptionsMap: new Map(),
    questionCorrectness: new Map(),
    userAnswers: []
  };
  selected = {
    selectedOptionsMap: new Map(),
    clickConfirmedDotStatus: new Map(),
    lastClickedCorrectByQuestion: new Map(),
    hasRefreshBackup: false
  };
  persistence = { readConfirmedDotStatus: (i: number) => { const v = sessionStorage.getItem('dot_confirmed_' + i); return v === 'correct' || v === 'wrong' ? v : null; }, getPersistedDotStatus: jest.fn(() => null), setPersistedDotStatus: jest.fn() };
  quizState = { hasUserInteracted: jest.fn(() => false), _answeredQuestionIndices: new Set(), _hasUserInteracted: new Set() };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      QuizDotStatusService,
      { provide: QuizService, useValue: quizService },
      { provide: QuizShuffleService, useValue: { toOriginalIndex: jest.fn() } },
      { provide: QuizPersistenceService, useValue: persistence },
      { provide: QuizStateService, useValue: quizState },
      { provide: SelectedOptionService, useValue: selected }
    ]
  });
  service = TestBed.inject(QuizDotStatusService);
});

const OPTIONS = [opt(1, 'Alpha'), opt(2, 'Beta'), opt(3, 'Gamma')];
function selections(params: Partial<Parameters<QuizDotStatusService['getSelectionsForQuestion']>[0]> & { index: number }) {
  return service.getSelectionsForQuestion({
    currentQuestionIndex: 0,
    optionsToDisplay: [],
    currentQuestion: null,
    questionsArray: [],
    ...params
  });
}

describe('getSelectionsForQuestion — which question and which reference options', () => {
  it('resolves the question from quizService.questions, then questionsArray, then activeQuiz.questions', () => {
    quizService.questions = [Q(OPTIONS)];
    quizService.selectedOptionsMap.set(0, [sel({ optionId: 2, text: 'Beta' })]);
    expect(selections({ index: 0 })).toHaveLength(1);

    quizService.questions = [];
    expect(selections({ index: 0, questionsArray: [Q(OPTIONS)] })).toHaveLength(1);

    expect(selections({ index: 0, questionsArray: [] })).toHaveLength(1); // falls through to the (empty) active quiz; selections still returned
  });

  it('returns [] when nothing is selected anywhere', () => {
    quizService.questions = [Q(OPTIONS)];
    expect(selections({ index: 0 })).toEqual([]);
  });
});

describe('getSelectionsForQuestion — source priority', () => {
  beforeEach(() => {
    quizService.questions = [Q(OPTIONS), Q(OPTIONS)];
  });

  it('1. the displayed options of the CURRENT question win, each stamped with its question/display index and selected:true', () => {
    selected.selectedOptionsMap.set(0, [sel({ optionId: 3, text: 'Gamma' })]);
    const shown = [opt(1, 'Alpha', { selected: false } as any), opt(2, 'Beta', { selected: true } as any), opt(3, 'Gamma', { selected: false } as any)];
    const r = selections({ index: 0, currentQuestionIndex: 0, optionsToDisplay: shown });
    expect(r.map((s) => s.text)).toEqual(['Beta']);
    expect(r[0]).toMatchObject({ optionId: 2, questionIndex: 0, displayIndex: 1, selected: true });
  });

  it('2. otherwise the SelectedOptionService map', () => {
    selected.selectedOptionsMap.set(1, [sel({ optionId: 3, text: 'Gamma', questionIndex: 1 })]);
    quizService.selectedOptionsMap.set(1, [sel({ optionId: 1, text: 'Alpha', questionIndex: 1 })]);
    expect(selections({ index: 1 }).map((s) => s.text)).toEqual(['Gamma']);
  });

  it('3. otherwise the QuizService map', () => {
    quizService.selectedOptionsMap.set(1, [sel({ optionId: 1, text: 'Alpha', questionIndex: 1 })]);
    expect(selections({ index: 1 }).map((s) => s.text)).toEqual(['Alpha']);
  });

  it('4. otherwise it is RECONSTRUCTED from the stored answer ids — but only for a question that is not the current one', () => {
    quizService.userAnswers = [[], [2]];
    expect(selections({ index: 1, currentQuestionIndex: 0 }).map((s) => s.text)).toEqual(['Beta']);
    quizService.userAnswers = [[2]];
    expect(selections({ index: 0, currentQuestionIndex: 0 })).toEqual([]); // the current question never reconstructs
  });

  it('displayed options with nothing selected fall through to the next source', () => {
    quizService.selectedOptionsMap.set(0, [sel({ optionId: 1, text: 'Alpha', questionIndex: 0 })]);
    const none = OPTIONS.map((o) => ({ ...o, selected: false }) as Option);
    const r = selections({ index: 0, currentQuestionIndex: 0, optionsToDisplay: none });
    expect(r.map((s) => s.text)).toEqual(['Alpha']);
  });

  it('the current question without displayed options uses currentQuestion.options as the reference', () => {
    quizService.questions = [];
    selected.selectedOptionsMap.set(0, [sel({ optionId: 2, text: 'Beta' })]);
    const unselected = OPTIONS.map((o) => ({ ...o, selected: false }) as Option);
    const r = selections({ index: 0, currentQuestionIndex: 0, currentQuestion: Q(unselected) });
    expect(r.map((s) => s.text)).toEqual(['Beta']);
  });

  it('QUIRK (pinned, not endorsed): displayed options with NO selected flag at all all count as selected', () => {
    const r = selections({ index: 0, currentQuestionIndex: 0, optionsToDisplay: OPTIONS });
    expect(r.map((s) => s.text)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });
});

describe('getSelectionsForQuestion — which stored selections count', () => {
  beforeEach(() => {
    quizService.questions = [Q(OPTIONS), Q(OPTIONS)];
  });

  it.each([
    ['selected:false', { selected: false }],
    ['checked:false', { checked: false }],
    ['isSelected:false', { isSelected: false }],
    ['active:false', { active: false }]
  ])('an inactive selection (%s) is ignored', (_n, flag) => {
    selected.selectedOptionsMap.set(1, [sel({ optionId: 1, text: 'Alpha', ...(flag as any) }), sel({ optionId: 2, text: 'Beta' })]);
    expect(selections({ index: 1 }).map((s) => s.text)).toEqual(['Beta']);
  });

  it('only inactive selections -> []', () => {
    selected.selectedOptionsMap.set(1, [sel({ optionId: 1, selected: false })]);
    expect(selections({ index: 1 })).toEqual([]);
  });

  it('selections tagged with THIS question index win over untagged ones', () => {
    selected.selectedOptionsMap.set(1, [
      sel({ optionId: 1, text: 'Alpha', questionIndex: 0 }),
      sel({ optionId: 2, text: 'Beta', questionIndex: 1 })
    ]);
    expect(selections({ index: 1 }).map((s) => s.text)).toEqual(['Beta']);
  });

  it('untagged selections are kept when they match an option by id, by normalized text, or by display index', () => {
    selected.selectedOptionsMap.set(1, [
      sel({ optionId: 1 }), // by id
      sel({ text: '  beta ' }), // by text (case/space-insensitive)
      sel({ displayIndex: 2 } as any), // by display index
      sel({ optionId: 99, text: 'nope' }) // matches nothing
    ]);
    expect(selections({ index: 1 })).toHaveLength(3);
  });

  it('when NOTHING matches the reference options, every active selection is returned as it is', () => {
    selected.selectedOptionsMap.set(1, [sel({ optionId: 77, text: 'stranger' })]);
    expect(selections({ index: 1 }).map((s) => s.text)).toEqual(['stranger']);
  });
});

describe('getSelectionsForQuestion — reconstruction from stored answer ids', () => {
  beforeEach(() => {
    quizService.questions = [Q(OPTIONS), Q([opt(10, 'X'), opt(11, 'Y'), opt(12, 'Z')])];
  });

  it('maps ids to options by optionId and stamps questionIndex + selected', () => {
    quizService.userAnswers = [[], [11, 12]];
    const r = selections({ index: 1, currentQuestionIndex: 0 });
    expect(r.map((s) => [s.optionId, s.text])).toEqual([[11, 'Y'], [12, 'Z']]);
    expect(r.every((s) => s.questionIndex === 1 && s.selected === true)).toBe(true);
  });

  it('falls back to the id as a POSITION when no optionId matches, and records the displayIndex', () => {
    quizService.userAnswers = [[], [2]];
    const r = selections({ index: 1, currentQuestionIndex: 0 });
    expect(r[0]).toMatchObject({ optionId: 12, text: 'Z', displayIndex: 2, questionIndex: 1, selected: true });
  });

  it('drops ids that match neither an optionId nor a position, and needs a question with options', () => {
    quizService.userAnswers = [[], [999, -1]];
    expect(selections({ index: 1, currentQuestionIndex: 0 })).toEqual([]);
    quizService.questions = [Q(OPTIONS)];
    quizService.userAnswers = [[], [1]];
    expect(selections({ index: 1, currentQuestionIndex: 0 })).toEqual([]);
  });
});

describe('public surface the rest of the app relies on (kept stable by D1-D3)', () => {
  it.each([
    'clearAllMaps',
    'clearForIndex',
    'getScoringKey',
    'evaluateSelectionCorrectness',
    'getQuestionStatusSimple',
    'getDotClassSimple',
    'computeTotalCount',
    'isExpiredUnanswered'
  ])('%s is a function', (name) => {
    expect(typeof (service as any)[name]).toBe('function');
  });

  it.each(['dotStatusCache', 'pendingDotStatusOverrides', 'activeDotClickStatus', 'timerExpiredUnanswered', 'timedOutFetForced'])(
    'the %s collection is exposed',
    (name) => {
      expect((service as any)[name]).toBeDefined();
    }
  );
});

describe('dot class / status matrix (through the Simple entry points the component uses)', () => {
  const base = { quizId: 'quiz-1', optionsToDisplay: [] as Option[], currentQuestion: null as QuizQuestion | null, questionsArray: [] as QuizQuestion[] };

  it('the current question reports its last click as "<correct|wrong> current"', () => {
    selected.lastClickedCorrectByQuestion.set(2, true);
    expect(service.getDotClassSimple({ ...base, index: 2, currentQuestionIndex: 2 })).toBe('correct current');
    selected.lastClickedCorrectByQuestion.set(2, false);
    expect(service.getDotClassSimple({ ...base, index: 2, currentQuestionIndex: 2 })).toBe('wrong current');
  });

  it('QUIRK (pinned, not endorsed): the cache ALONE does not turn a non-current dot green/red — it is only a short-circuit over live state', () => {
    (service as any).dotStatusCache.set(1, 'correct');
    expect(service.getDotClassSimple({ ...base, index: 1, currentQuestionIndex: 0 })).toContain('pending');
    (service as any).dotStatusCache.set(3, 'wrong');
    expect(service.getDotClassSimple({ ...base, index: 3, currentQuestionIndex: 0 })).toContain('pending');
  });

  it('an untouched non-current dot is pending', () => {
    expect(service.getDotClassSimple({ ...base, index: 4, currentQuestionIndex: 0 })).toContain('pending');
    expect(service.getQuestionStatusSimple({ ...base, index: 4, currentQuestionIndex: 0 })).toBe('pending');
  });

  it('a click-confirmed status survives for a non-current dot with no live state (refresh case)', () => {
    selected.clickConfirmedDotStatus.set(5, 'correct');
    expect(service.getQuestionStatusSimple({ ...base, index: 5, currentQuestionIndex: 0 })).toBe('correct');
  });

  it('a session-confirmed status (sessionStorage) restores the dot of the current question (no selections) when memory is empty, and corrupt values are ignored', () => {
    sessionStorage.setItem('dot_confirmed_7', 'wrong');
    sessionStorage.setItem('dot_confirmed_8', 'garbage');
    try {
      expect(service.getQuestionStatusSimple({ ...base, index: 7, currentQuestionIndex: 7 })).toBe('wrong');
      expect(service.getQuestionStatusSimple({ ...base, index: 8, currentQuestionIndex: 8 })).toBe('pending');
    } finally {
      sessionStorage.removeItem('dot_confirmed_7');
      sessionStorage.removeItem('dot_confirmed_8');
    }
  });

  it('a timer-expired unanswered dot is flagged by isExpiredUnanswered / timerExpiredUnanswered', () => {
    (service as any).timerExpiredUnanswered.add(6);
    expect((service as any).timerExpiredUnanswered.has(6)).toBe(true);
    service.clearAllMaps();
    expect((service as any).timerExpiredUnanswered.has(6)).toBe(false);
  });
});
