import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { of, Subject } from 'rxjs';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

import { SocAnswerProcessingService } from './soc-answer-processing.service';
import { AutoRevealService } from './answer-processing/auto-reveal.service';
import { ExplanationTextService } from '@features/topic-quiz/session/services/explanation/explanation-text.service';
import { FeedbackService } from '@features/topic-quiz/session/services/feedback/feedback.service';
import { NextButtonStateService } from '@features/topic-quiz/session/state/next-button-state.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import { TopicQuizTypeRegistry } from '@features/topic-quiz/session/services/api/topic-quiz-type-registry.service';
import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { SharedOptionExplanationService } from '@features/topic-quiz/session/services/shared-option/shared-option-explanation.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import { TimerService } from '@features/topic-quiz/session/services/timer/timer.service';
import { API_BASE_URL } from '@core/tokens/api-base-url.token';
import { IDLE_VERDICT_STATE } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import { answerStateStub } from '@features/topic-quiz/session/testing/answer-state-stub';
import { norm } from '@shared/utils/text-norm';

/**
 * CHARACTERIZATION of SocAnswerProcessingService (the safety net for its split).
 *
 * Every scenario drives a public click entry (processMultiAnswerClick / processSingleAnswerClick) or the auto-reveal, with every collaborator replaced by a stub
 * that RECORDS each call (service, method, arguments) in order. After the click the timers are flushed, so the log also captures the setTimeout-scheduled FET
 * emits and their order. The log plus the final component and binding state is compared with `soc-answer-processing.golden.json`, recorded from the UNREFACTORED
 * service (`SOC_AP_GOLDEN=write`). Never regenerate it to make a failing test pass: a diff here is a behaviour change.
 */

const GOLDEN = join(__dirname, 'soc-answer-processing.golden.json');
const Q_MULTI = 'When is creating a custom attribute directive a good choice?';
const Q_SINGLE = 'What does the async pipe do?';
const MULTI_TEXTS = ['reuse DOM behavior', 'encapsulate cross-cutting behavior', 'keep repeated logic in one place', 'display a new section of UI'];
const SINGLE_TEXTS = ['subscribes and unwraps', 'declares a route', 'creates a module', 'compiles a template'];

let log: string[];
let verdictState: QuestionVerdictState;
let correctTexts: string[];
let terminal$: Subject<any>;

const short = (v: any): any => {
  if (v === undefined) return '~undef';
  if (typeof v === 'function') return '~fn';
  if (v instanceof Set) return { set: [...v].map(short) };
  if (v instanceof Map) return { map: [...v.entries()].map(short) };
  if (Array.isArray(v)) return v.map(short);
  if (v && typeof v === 'object') {
    if (typeof v.optionBindings === 'function' || typeof v.emitExplanation === 'function') return '~comp';
    const o: any = {};
    for (const k of Object.keys(v).sort()) o[k] = short(v[k]);
    return o;
  }
  return v;
};
const L = (name: string, ...args: any[]) => log.push(name + '(' + args.map((a) => JSON.stringify(short(a))).join(', ') + ')');
const rec = (svc: string, fns: Record<string, (...a: any[]) => any>) => {
  const out: any = {};
  for (const [k, f] of Object.entries(fns)) out[k] = typeof f === 'function' ? (...a: any[]) => { L(svc + '.' + k, ...a); return f(...a); } : f;
  return out;
};

function state(patch: Partial<QuestionVerdictState>): QuestionVerdictState {
  return { ...IDLE_VERDICT_STATE, ...patch } as QuestionVerdictState;
}
const sv = (pairs: [string, boolean][]) => new Map(pairs.map(([t, c]) => [norm(t), c] as [string, boolean]));

function makeComp(texts: string[], correctCount: number, qText: string, picked: number[]) {
  const opts = texts.map((text, i) => ({ optionId: i + 1, text, correct: i < correctCount }));
  let bindings: any[] = opts.map((o, i) => ({ option: { ...o, active: true }, index: i, isSelected: picked.includes(i), isCorrect: null, disabled: false }));
  let shown = false;
  const comp: any = {
    optionsToDisplay: opts,
    optionBindings: Object.assign(() => bindings, { set: (n: any[]) => { bindings = n; L('comp.optionBindings.set', n.map((b) => ({ i: b.index, sel: b.isSelected, dis: b.disabled, cor: b.isCorrect }))); } }),
    currentQuestion: () => ({ questionText: qText, options: opts, explanation: 'Because.' }),
    getQuestionAtDisplayIndex: () => ({ questionText: qText, options: opts, explanation: 'Because.' }),
    disabledOptionsPerQuestion: new Map<number, Set<number>>(),
    _multiSelectByQuestion: new Map<number, Set<number>>([[0, new Set(picked)]]),
    quizId: () => 'directives',
    showFeedback: Object.assign(() => shown, { set: (v: boolean) => { shown = v; L('comp.showFeedback.set', v); } }),
    cdRef: { markForCheck: () => L('comp.cdRef.markForCheck'), detectChanges: () => L('comp.cdRef.detectChanges') },
    showExplanationChange: { emit: (v: any) => L('comp.showExplanationChange.emit', v) },
    emitExplanation: (i: number, f: boolean) => L('comp.emitExplanation', i, f)
  };
  return comp;
}

function finalState(comp: any) {
  const c: any = TestBed.inject(QuizService);
  return short({
    bindings: comp.optionBindings().map((b: any) => ({ i: b.index, sel: b.isSelected, dis: b.disabled, cor: b.isCorrect, act: b.option?.active, css: b.cssClasses, fb: b.option?.feedback, icon: b.option?.showIcon })),
    disabled: comp.disabledOptionsPerQuestion,
    multiSelect: comp._multiSelectByQuestion,
    feedbackDisplay: comp._feedbackDisplay,
    showFeedback: comp.showFeedback(),
    fetBypass: (TestBed.inject(ExplanationTextService) as any).fetBypassForQuestion,
    completion: c.multiAnswerCompletion,
    perfect: c.multiAnswerPerfect,
    resolved: c.questionResolved,
    session: Object.keys(sessionStorage).sort().map((k) => [k, sessionStorage.getItem(k)])
  });
}

interface Scenario { name: string; run: (svc: SocAnswerProcessingService) => any }
const scenarios: Scenario[] = [];
const add = (name: string, run: Scenario['run']) => scenarios.push({ name, run });

function multi(name: string, picked: number[], clicked: number, v: Partial<QuestionVerdictState>, extra: { shuffled?: boolean } = {}) {
  add('multi: ' + name, (svc) => {
    verdictState = state(v);
    correctTexts = MULTI_TEXTS.slice(0, 3);
    const comp = makeComp(MULTI_TEXTS, 3, Q_MULTI, picked);
    svc.processMultiAnswerClick({ comp, index: clicked, binding: comp.optionBindings()[clicked], qIdx: 0, displayIdx: 0, durableSet: new Set(picked), effectiveCorrectIndices: [0, 1, 2], effectiveCorrectCount: 3, isShuffled: !!extra.shuffled });
    return comp;
  });
}
function multiThenTerminal(name: string, picked: number[], clicked: number, v: Partial<QuestionVerdictState>, terminal: Partial<QuestionVerdictState>, showing = Q_MULTI) {
  add('multi+terminal: ' + name, (svc) => {
    verdictState = state(v);
    correctTexts = MULTI_TEXTS.slice(0, 3);
    const comp = makeComp(MULTI_TEXTS, 3, Q_MULTI, picked);
    svc.processMultiAnswerClick({ comp, index: clicked, binding: comp.optionBindings()[clicked], qIdx: 0, displayIdx: 0, durableSet: new Set(picked), effectiveCorrectIndices: [0, 1, 2], effectiveCorrectCount: 3, isShuffled: false });
    // a second click on the same question must not add a second wait
    svc.processMultiAnswerClick({ comp, index: clicked, binding: comp.optionBindings()[clicked], qIdx: 0, displayIdx: 0, durableSet: new Set(picked), effectiveCorrectIndices: [0, 1, 2], effectiveCorrectCount: 3, isShuffled: false });
    if (showing !== Q_MULTI) comp.currentQuestion = () => ({ questionText: showing, options: [] });
    verdictState = state(terminal);
    terminal$.next({ quizId: 'directives', questionText: Q_MULTI, state: verdictState });
    return comp;
  });
}
function single(name: string, picked: number[], clicked: number, v: Partial<QuestionVerdictState>, extra: { shuffled?: boolean } = {}) {
  add('single: ' + name, (svc) => {
    verdictState = state(v);
    correctTexts = [SINGLE_TEXTS[1]];
    const comp = makeComp(SINGLE_TEXTS, 0, Q_SINGLE, picked);
    // the correct option of the single-answer question is index 1
    comp.optionsToDisplay.forEach((o: any, i: number) => (o.correct = i === 1));
    comp.optionBindings().forEach((b: any, i: number) => (b.option.correct = i === 1));
    svc.processSingleAnswerClick({ comp, index: clicked, qIdx: 0, displayIdx: 0, durableSet: new Set(picked), effectiveCorrectIndices: [1], isShuffled: !!extra.shuffled });
    return comp;
  });
}
function reveal(name: string, texts: string[], correctCount: number, q: string, picked: number[], clicked: number, v: Partial<QuestionVerdictState>) {
  add('auto-reveal: ' + name, (svc) => {
    verdictState = state(v);
    correctTexts = texts.slice(0, correctCount);
    const comp = makeComp(texts, correctCount, q, picked);
    (TestBed.inject(AutoRevealService) as any).triggerAllIncorrectsExhaustedAutoReveal(comp, clicked, 0, 0);
    return comp;
  });
}

const M = MULTI_TEXTS, S = SINGLE_TEXTS;
// multi-answer
multi('first pick correct, check in flight', [0], 0, { phase: 'checking', selectedOptionTexts: [M[0]] });
multi('first pick correct, incomplete', [0], 0, { phase: 'incomplete', selectedOptionTexts: [M[0]], selectedVerdicts: sv([[M[0], true]]) });
multi('wrong pick first', [3], 3, { phase: 'incomplete', selectedOptionTexts: [M[3]], selectedVerdicts: sv([[M[3], false]]) });
multi('wrong pick first, nothing authorized', [3], 3, { phase: 'checking', selectedOptionTexts: [M[3]] });
multi('second correct pick, still incomplete', [0, 1], 1, { phase: 'incomplete', selectedOptionTexts: [M[0], M[1]], selectedVerdicts: sv([[M[0], true], [M[1], true]]) });
multi('completing pick (all three correct)', [0, 1, 2], 2, { phase: 'resolved', selectedOptionTexts: [M[0], M[1], M[2]], selectedVerdicts: sv([[M[0], true], [M[1], true], [M[2], true]]) });
multi('completing pick with an earlier wrong pick', [3, 0, 1, 2], 2, { phase: 'resolved', selectedOptionTexts: [M[3], M[0], M[1], M[2]], selectedVerdicts: sv([[M[3], false], [M[0], true], [M[1], true], [M[2], true]]) });
multi('complete, shuffled', [0, 1, 2], 1, { phase: 'resolved', selectedOptionTexts: [M[0], M[1], M[2]], selectedVerdicts: sv([[M[0], true], [M[1], true], [M[2], true]]) }, { shuffled: true });
multi('expired after a partial answer', [0], 0, { phase: 'expired', selectedOptionTexts: [M[0]], selectedVerdicts: sv([[M[0], true]]) });
multi('verdict error', [0], 0, { phase: 'error', selectedOptionTexts: [M[0]] });
multi('idle verdict', [1], 1, {});
multiThenTerminal('terminal verdict arrives perfect', [0, 1], 1, { phase: 'incomplete', selectedOptionTexts: [M[0], M[1]], selectedVerdicts: sv([[M[0], true], [M[1], true]]) }, { phase: 'resolved', isResolvedCorrect: true, selectedOptionTexts: [M[0], M[1], M[2]], selectedVerdicts: sv([[M[0], true], [M[1], true], [M[2], true]]) });
multiThenTerminal('terminal verdict arrives with a wrong pick (no respread)', [3, 0], 0, { phase: 'incomplete', selectedOptionTexts: [M[3], M[0]], selectedVerdicts: sv([[M[3], false], [M[0], true]]) }, { phase: 'resolved', isResolvedCorrect: true, selectedOptionTexts: M, selectedVerdicts: sv([[M[3], false], [M[0], true], [M[1], true], [M[2], true]]) });
multiThenTerminal('terminal verdict arrives after the user moved on (stale guard)', [0, 1], 1, { phase: 'incomplete', selectedOptionTexts: [M[0], M[1]], selectedVerdicts: sv([[M[0], true], [M[1], true]]) }, { phase: 'resolved', isResolvedCorrect: true, selectedOptionTexts: [M[0], M[1], M[2]], selectedVerdicts: sv([[M[0], true], [M[1], true], [M[2], true]]) }, Q_SINGLE);
// single-answer
single('correct pick, resolved', [1], 1, { phase: 'resolved', selectedOptionTexts: [S[1]], selectedVerdicts: sv([[S[1], true]]) });
single('wrong pick, resolved wrong', [0], 0, { phase: 'incomplete', selectedOptionTexts: [S[0]], selectedVerdicts: sv([[S[0], false]]) });
single('wrong pick, check in flight', [0], 0, { phase: 'checking', selectedOptionTexts: [S[0]] });
single('wrong pick, idle (pristine fallback)', [0], 0, {});
single('correct pick, idle (pristine fallback)', [1], 1, {});
single('correct pick, shuffled', [1], 1, { phase: 'resolved', selectedOptionTexts: [S[1]], selectedVerdicts: sv([[S[1], true]]) }, { shuffled: true });
single('second wrong pick', [0, 2], 2, { phase: 'incomplete', selectedOptionTexts: [S[0], S[2]], selectedVerdicts: sv([[S[0], false], [S[2], false]]) });
single('all wrong picked, exhausted', [0, 2, 3], 3, { phase: 'incomplete', selectedOptionTexts: [S[0], S[2], S[3]], selectedVerdicts: sv([[S[0], false], [S[2], false], [S[3], false]]) });
single('verdict error', [0], 0, { phase: 'error', selectedOptionTexts: [S[0]] });
// auto-reveal (all incorrects exhausted)
reveal('multi: one wrong picked, incomplete', M, 3, Q_MULTI, [3], 3, { phase: 'incomplete', selectedOptionTexts: [M[3]], selectedVerdicts: sv([[M[3], false]]) });
reveal('multi: complete and resolved', M, 3, Q_MULTI, [0, 1, 2, 3], 3, { phase: 'resolved', selectedOptionTexts: M, selectedVerdicts: sv(M.map((t, i) => [t, i < 3] as [string, boolean])) });
reveal('multi: expired', M, 3, Q_MULTI, [3], 3, { phase: 'expired', selectedOptionTexts: [M[3]], selectedVerdicts: sv([[M[3], false]]) });
reveal('multi: checking', M, 3, Q_MULTI, [3], 3, { phase: 'checking', selectedOptionTexts: [M[3]] });
reveal('single: all wrong picked, incomplete', S, 1, Q_SINGLE, [0, 2, 3], 3, { phase: 'incomplete', selectedOptionTexts: [S[0], S[2], S[3]], selectedVerdicts: sv([[S[0], false], [S[2], false], [S[3], false]]) });
reveal('single: resolved', S, 1, Q_SINGLE, [0, 2, 3, 1], 1, { phase: 'resolved', selectedOptionTexts: S, selectedVerdicts: sv(S.map((t, i) => [t, i === 1] as [string, boolean])) });
reveal('single: expired', S, 1, Q_SINGLE, [0], 0, { phase: 'expired', selectedOptionTexts: [S[0]], selectedVerdicts: sv([[S[0], false]]) });
reveal('single: idle', S, 1, Q_SINGLE, [0, 2, 3], 3, {});

beforeEach(() => {
  sessionStorage.clear();
  log = [];
  verdictState = IDLE_VERDICT_STATE;
  correctTexts = [];
  terminal$ = new Subject<any>();
  jest.useFakeTimers();
  jest.spyOn(console, 'error').mockImplementation((...a: any[]) => { L('console.error', String(a[0]), a[1] instanceof Error ? a[1].message : '~'); });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'debug').mockImplementation(() => undefined);

  const quizState = answerStateStub();
  const quizStub: any = {
    quizId: 'directives',
    get questions() { return [{ questionText: Q_MULTI, options: [], explanation: 'Because.' }]; },
    getQuestionsInDisplayOrder: () => [{ questionText: Q_MULTI, options: [], explanation: 'Because.' }],
    getCurrentQuestionIndex: () => 0,
    currentQuestionIndex: 0,
    isShuffleEnabled: () => false,
    shuffledQuestions: [],
    quizInitialState: [],
    totalQuestions: () => 1,
    getPristineCorrectTextsForQuestion: () => new Set(correctTexts.map((t) => norm(t))),
    resolveActiveQuestionIndex: () => 0,
    ...quizState,
    quizReset$: of(undefined)
  };
  const wrappedQuiz = new Proxy(quizStub, {
    get(t, p, r) {
      const v = Reflect.get(t, p, r);
      if (typeof v === 'function' && typeof p === 'string' && /^(setAnswered|scoreDirectly|markQuestion|setMultiAnswer|markMulti|setQuestionResolved|incrementScore|updateScore|recordAnswer|markAnswered)/.test(p)) {
        return (...a: any[]) => { L('quizService.' + p, ...a); return v.apply(t, a); };
      }
      return v;
    }
  });

  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => null } }, params: of({}) } },
      { provide: API_BASE_URL, useValue: 'https://api.test/api' },
      {
        provide: ExplanationTextService,
        useValue: rec('explanation', {
          unlockExplanation: () => undefined,
          lockExplanation: () => undefined,
          storeFormattedExplanation: () => undefined,
          setExplanationText: () => undefined,
          emitFormatted: () => undefined,
          setShouldDisplayExplanation: () => undefined,
          setIsExplanationTextDisplayed: () => undefined,
          setResetComplete: () => undefined,
          setCurrentQuestionExplanation: () => undefined,
          formatExplanation: (_q: any, i: number[], t: string) => `[${i.join(',')}] ${t}`,
          ...({ fetBypassForQuestion: new Map<number, boolean>(), _fetLocked: true } as any)
        })
      },
      { provide: QuizStateService, useValue: rec('quizState', { setDisplayState: () => undefined, setAnswered: () => undefined, setAnswerSelected: () => undefined }) },
      { provide: NextButtonStateService, useValue: rec('nextButton', { setNextButtonState: () => undefined, forceEnable: () => undefined, evaluateNextButtonState: () => undefined }) },
      { provide: SelectionMessageService, useValue: rec('selectionMessage', { forceNextButtonMessage: () => undefined, computeFinalMessage: () => ({ content: 'msg', selectionState: 'x' }), isCompletedInSession: () => false, setSelectionMessage: () => undefined, updateSelectionMessage: () => undefined, pushMessage: () => undefined, pushMessageIfChanged: () => undefined }) },
      { provide: SharedOptionExplanationService, useValue: rec('sharedExplanation', { resolveExplanationText: () => 'fet', emitExplanation: () => undefined }) },
      { provide: QuizService, useValue: wrappedQuiz },
      {
        provide: SelectedOptionService,
        useValue: rec('selectedOption', {
          uiSelectedTextsForQuestion: () => new Set<string>(),
          getSelectedOptionsForQuestion: () => [],
          setSelectedOptionsForQuestion: () => undefined,
          setSelectedOption: () => undefined, addToSelectionHistory: () => undefined,
          setAnswered: () => undefined,
          setUiSelectedTextsForQuestion: () => undefined,
          ...({ stopTimer$: of(undefined), selectedOptionsMap: new Map(), clickConfirmedDotStatus: new Map() } as any)
        })
      },
      { provide: TimerService, useValue: rec('timer', { stopTimer: () => undefined, resetTimer: () => undefined, ...({ expired$: of() } as any) }) },
      { provide: FeedbackService, useValue: rec('feedback', { setCorrectMessage: () => '' }) },
      {
        provide: QuestionVerdictService,
        useValue: {
          terminalVerdicts$: terminal$.asObservable(),
          verdictFor: () => ({ ...verdictState, correctOptionTexts: verdictState.phase === 'resolved' || verdictState.phase === 'expired' ? [...correctTexts] : [] }),
          verdictForOption: (_q: string, _t: string, text: string) => {
            const j = verdictState.selectedVerdicts?.get(norm(text));
            return typeof j === 'boolean' ? j : null;
          }
        }
      },
      { provide: TopicQuizTypeRegistry, useValue: { isMultiAnswer: () => correctTexts.length > 1 } }
    ]
  });
});

afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('SocAnswerProcessingService characterization', () => {
  const golden: Record<string, any> = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, 'utf8')) : {};
  const recorded: Record<string, any> = {};

  afterAll(() => {
    if (process.env['SOC_AP_GOLDEN'] === 'write') writeFileSync(GOLDEN, JSON.stringify(recorded, null, 1) + '\n');
  });

  it.each(scenarios.map((s) => [s.name, s] as const))('%s', (name, s) => {
    const svc = TestBed.inject(SocAnswerProcessingService);
    const comp = s.run(svc);
    jest.advanceTimersByTime(2000);
    const out = { log: [...log], state: finalState(comp) };
    recorded[name] = out;
    expect(out.log.filter((l: string) => /is not a function|Cannot read prop|undefined \(reading/.test(l))).toEqual([]); // a stub gap would hide as a swallowed error
    if (process.env['SOC_AP_GOLDEN'] === 'write') return;
    expect(golden[name]).toBeDefined();
    expect(out).toEqual(golden[name]);
  });
});

// Compile-time guard: the real component must satisfy the narrow host interface the service now declares.
import type { SharedOptionComponent } from '@features/topic-quiz/session/components/question/answer/shared-option-component/shared-option.component';
import type { AnswerProcessingHost } from './answer-processing/answer-processing-host';
export const _hostIsSatisfiedByTheComponent: (c: SharedOptionComponent) => AnswerProcessingHost = (c) => c;
