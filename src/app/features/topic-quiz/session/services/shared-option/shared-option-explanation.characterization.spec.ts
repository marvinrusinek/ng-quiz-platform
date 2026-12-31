import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

import { SharedOptionExplanationService } from './shared-option-explanation.service';
import { ExplanationTextService } from '@features/topic-quiz/session/services/explanation/explanation-text.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizDataLoaderService } from '@features/topic-quiz/session/data/quiz-data-loader.service';
import { QuizAnswerEvaluationService } from '@features/topic-quiz/session/data/quiz-answer-evaluation.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import { IDLE_VERDICT_STATE } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import { QuestionType } from '@shared/models';
import { norm } from '@shared/utils/text-norm';

/**
 * CHARACTERIZATION of SharedOptionExplanationService (the safety net for its refactoring).
 *
 * Every scenario drives a public entry (emitExplanation, resolveExplanationText, resolveAndEmitExplanation, resolveDisplayIndex) with API-shaped questions (options carry
 * only `text`, as the live API returns them) and a stubbed verdict store; every call into ExplanationTextService and QuizStateService is RECORDED in order, the animation
 * frame that verifies the written text is flushed, and a terminal verdict can arrive afterwards. The log and the results are compared with
 * `shared-option-explanation.golden.json`, recorded from the UNREFACTORED service (`SOE_GOLDEN=write`). Never regenerate it to make a failing test pass.
 */

const GOLDEN = join(__dirname, 'shared-option-explanation.golden.json');
const Q_SINGLE = 'What does the async pipe do?';
const Q_MULTI = 'Which of these are lifecycle hooks?';
const S = ['subscribes and unwraps', 'declares a route', 'creates a module', 'compiles a template'];
const M = ['ngOnInit', 'ngOnDestroy', 'ngDoCheck', 'ngRoute'];
const EXPL = 'Because the async pipe subscribes for you.';

let log: string[];
let verdict: QuestionVerdictState;
let terminal$: Subject<any>;
let formattedSig: string | null;
let selectedFromService: any[];
let displayOrder: any[] | null;

const sh = (v: any): any => {
  if (v === undefined) return '~undef';
  if (typeof v === 'function') return '~fn';
  if (v instanceof Set) return { set: [...v].map(sh) };
  if (v instanceof Map) return { map: [...v.entries()].map(sh) };
  if (Array.isArray(v)) return v.map(sh);
  if (v && typeof v === 'object') { const o: any = {}; for (const k of Object.keys(v).sort()) o[k] = sh(v[k]); return o; }
  return v;
};
const L = (name: string, ...a: any[]) => log.push(name + '(' + a.map((x) => JSON.stringify(sh(x))).join(', ') + ')');
const rec = (svc: string, base: any) =>
  new Proxy(base, {
    get(t, p, r) {
      if (typeof p !== 'string' || p === 'then' || p.startsWith('ɵ')) return Reflect.get(t, p, r);
      const v = Reflect.get(t, p, r);
      if (typeof v === 'function') return (...a: any[]) => { L(svc + '.' + p, ...a); return v(...a); };
      return v;
    },
    set(t, p, v) { L(svc + '.' + String(p) + '=', v); (t as any)[p] = v; return true; }
  });
const state = (patch: Partial<QuestionVerdictState>): QuestionVerdictState => ({ ...IDLE_VERDICT_STATE, ...patch } as QuestionVerdictState);
const sv = (pairs: [string, boolean][]) => new Map(pairs.map(([t, c]) => [norm(t), c] as [string, boolean]));

const question = (texts: string[], text: string, multi: boolean) => ({ questionText: text, explanation: 'LOCAL TEXT must never be used', type: multi ? QuestionType.MultipleAnswer : QuestionType.SingleAnswer, options: texts.map((t, i) => ({ optionId: i + 1, text: t })) });

function ctx(multi: boolean, selected: number[], over: any = {}) {
  const texts = multi ? M : S;
  const q: any = question(texts, multi ? Q_MULTI : Q_SINGLE, multi);
  const opts = q.options.map((o: any, i: number) => ({ ...o, selected: selected.includes(i) }));
  const bindings = opts.map((o: any, i: number) => ({ option: o, index: i, isSelected: selected.includes(i) }));
  return { resolvedIndex: 0, question: q, currentQuestion: q, quizId: 'qz', optionBindings: bindings, optionsToDisplay: opts, isMultiMode: multi, ...over };
}

interface Scenario { name: string; run: (svc: SharedOptionExplanationService) => any }
const scenarios: Scenario[] = [];
const add = (name: string, run: Scenario['run']) => scenarios.push({ name, run });
const phases = {
  resolvedSingle: () => state({ phase: 'resolved', isResolvedCorrect: true, explanation: EXPL, correctOptionTexts: [S[0]], selectedOptionTexts: [S[0]], selectedVerdicts: sv([[S[0], true]]) }),
  wrongSingle: () => state({ phase: 'resolved', isResolvedCorrect: false, explanation: EXPL, correctOptionTexts: [S[0]], selectedOptionTexts: [S[1]], selectedVerdicts: sv([[S[1], false]]) }),
  resolvedMulti: () => state({ phase: 'resolved', isResolvedCorrect: true, explanation: EXPL, correctOptionTexts: M.slice(0, 3), selectedOptionTexts: M.slice(0, 3), selectedVerdicts: sv(M.slice(0, 3).map((t) => [t, true] as [string, boolean])) }),
  incompleteMulti: () => state({ phase: 'incomplete', remainingCorrectCount: 2, selectedOptionTexts: [M[0]], selectedVerdicts: sv([[M[0], true]]) }),
  expiredMulti: () => state({ phase: 'expired', explanation: EXPL, correctOptionTexts: M.slice(0, 3), selectedOptionTexts: [M[0]], selectedVerdicts: sv([[M[0], true]]) }),
  checking: () => state({ phase: 'checking', selectedOptionTexts: [M[0]] }),
  error: () => state({ phase: 'error', selectedOptionTexts: [M[0]] })
};

// emitExplanation
add('emit single: resolved, skipGuard', (s) => { verdict = phases.resolvedSingle(); s.emitExplanation(ctx(false, [0]) as any, true); });
add('emit single: resolved, guarded, one pick', (s) => { verdict = phases.resolvedSingle(); s.emitExplanation(ctx(false, [0]) as any, false); });
add('emit single: wrong pick resolved, guarded', (s) => { verdict = phases.wrongSingle(); s.emitExplanation(ctx(false, [1]) as any, false); });
add('emit single: idle, guarded, one pick (blocked)', (s) => { verdict = state({}); s.emitExplanation(ctx(false, [0]) as any, false); });
add('emit single: checking, guarded, one pick', (s) => { verdict = state({ phase: 'checking', selectedOptionTexts: [S[0]] }); s.emitExplanation(ctx(false, [0]) as any, false); });
add('emit single: idle, skipGuard, then the verdict arrives', (s) => { verdict = state({}); s.emitExplanation(ctx(false, [0]) as any, true); verdict = phases.resolvedSingle(); terminal$.next({ quizId: 'qz', questionText: Q_SINGLE, state: verdict }); });
add('emit single: no UI selection, resolved verdict, guarded', (s) => { verdict = phases.resolvedSingle(); s.emitExplanation(ctx(false, []) as any, false); });
add('emit single: pick known only to the selection service', (s) => { verdict = phases.resolvedSingle(); selectedFromService = [{ text: S[0], selected: true }]; s.emitExplanation(ctx(false, []) as any, false); });
add('emit multi: idle, one pick, guarded (passes the guard, waits for the verdict)', (s) => { verdict = state({}); s.emitExplanation(ctx(true, [0]) as any, false); verdict = phases.resolvedMulti(); terminal$.next({ quizId: 'qz', questionText: Q_MULTI, state: verdict }); });
add('emit multi: idle, no pick, guarded (blocked)', (s) => { verdict = state({}); s.emitExplanation(ctx(true, []) as any, false); });
add('emit multi: checking, one pick, guarded', (s) => { verdict = phases.checking(); s.emitExplanation(ctx(true, [0]) as any, false); });
add('emit multi: error, one pick, guarded', (s) => { verdict = phases.error(); s.emitExplanation(ctx(true, [0]) as any, false); });
add('emit multi: incomplete, guarded', (s) => { verdict = phases.incompleteMulti(); s.emitExplanation(ctx(true, [0]) as any, false); });
add('emit multi: resolved, guarded', (s) => { verdict = phases.resolvedMulti(); s.emitExplanation(ctx(true, [0, 1, 2]) as any, false); });
add('emit multi: expired, guarded', (s) => { verdict = phases.expiredMulti(); s.emitExplanation(ctx(true, [0]) as any, false); });
add('emit multi: resolved, skipGuard', (s) => { verdict = phases.resolvedMulti(); s.emitExplanation(ctx(true, [0, 1, 2]) as any, true); });
add('emit: shuffled display order (question at index differs from the canonical one)', (s) => { displayOrder = [question(M, Q_MULTI, true)]; verdict = phases.resolvedMulti(); s.emitExplanation(ctx(true, [0, 1, 2]) as any, true); });
add('emit: no question options at all (guard)', (s) => { verdict = phases.resolvedSingle(); const c: any = ctx(false, [0]); c.question = { questionText: Q_SINGLE }; c.currentQuestion = c.question; displayOrder = [{ questionText: Q_SINGLE }]; s.emitExplanation(c, false); });
add('emit single: written text is NOT what the signal shows afterwards (the frame re-applies it)', (s) => { verdict = phases.resolvedSingle(); formattedSig = 'something else'; s.emitExplanation(ctx(false, [0]) as any, true); });
add('emit single: the signal shows the written text (the frame only clears the pending index)', (s) => { verdict = phases.resolvedSingle(); formattedSig = '__SAME__'; s.emitExplanation(ctx(false, [0]) as any, true); });

// resolveExplanationText
add('text single: resolved, with bindings', (s) => { verdict = phases.resolvedSingle(); return s.resolveExplanationText(ctx(false, [0]) as any); });
add('text single: wrong pick resolved (reveal still lists the correct option)', (s) => { verdict = phases.wrongSingle(); return s.resolveExplanationText(ctx(false, [1]) as any); });
add('text multi: resolved', (s) => { verdict = phases.resolvedMulti(); return s.resolveExplanationText(ctx(true, [0, 1, 2]) as any); });
add('text multi: expired', (s) => { verdict = phases.expiredMulti(); return s.resolveExplanationText(ctx(true, [0]) as any); });
add('text: idle verdict gives no explanation', (s) => { verdict = state({}); return s.resolveExplanationText(ctx(false, [0]) as any); });
add('text: no bindings and no options falls back to the authorized text', (s) => { verdict = phases.resolvedSingle(); return s.resolveExplanationText(ctx(false, [], { optionBindings: [], optionsToDisplay: [] }) as any); });
add('text: bindings given as a function', (s) => { verdict = phases.resolvedSingle(); const c: any = ctx(false, [0]); const b = c.optionBindings; c.optionBindings = () => b; return s.resolveExplanationText(c); });
add('text: question missing from the canonical list', (s) => { verdict = phases.resolvedSingle(); const c: any = ctx(false, [0]); c.question = null; return s.resolveExplanationText(c); });

// resolveAndEmitExplanation
const params = (over: any = {}) => ({ questionIndex: 0, activeQuestionIndex: 0, currentQuestion: question(S, Q_SINGLE, false) as any, quizId: 'qz', optionBindings: ctx(false, [0]).optionBindings, optionsToDisplay: ctx(false, [0]).optionsToDisplay, isMultiMode: false, getQuestionAtDisplayIndex: (i: number) => (i === 0 ? (question(S, Q_SINGLE, false) as any) : null), ...over });
add('resolveAndEmit: ordinary', (s) => { verdict = phases.resolvedSingle(); s.resolveAndEmitExplanation(params(), true); });
add('resolveAndEmit: stale deferred call for another question is dropped', (s) => { verdict = phases.resolvedSingle(); s.resolveAndEmitExplanation(params({ questionIndex: 3, activeQuestionIndex: 0, currentQuestion: question(M, Q_MULTI, true) }), true); });
add('resolveAndEmit: active index not finite falls back to the question index', (s) => { verdict = phases.resolvedSingle(); s.resolveAndEmitExplanation(params({ activeQuestionIndex: NaN, questionIndex: 0 }), true); });
add('resolveAndEmit: neither index finite', (s) => { verdict = phases.resolvedSingle(); s.resolveAndEmitExplanation(params({ activeQuestionIndex: NaN, questionIndex: NaN }), true); });

// resolveDisplayIndex (pure)
add('resolveDisplayIndex table', (s) => ({
  explicit: s.resolveDisplayIndex(2.7, () => 5, 6, 7),
  negative: s.resolveDisplayIndex(-3, () => 5, 6, 7),
  active: s.resolveDisplayIndex(NaN, () => 5, 6, 7),
  current: s.resolveDisplayIndex(NaN, () => undefined as any, 6, 7),
  resolved: s.resolveDisplayIndex(NaN, () => undefined as any, undefined as any, 7),
  none: s.resolveDisplayIndex(NaN, () => undefined as any, undefined as any, null)
}));

beforeAll(() => { if (typeof (globalThis as any).structuredClone !== 'function') (globalThis as any).structuredClone = (v: any) => JSON.parse(JSON.stringify(v)); });

beforeEach(() => {
  log = [];
  verdict = IDLE_VERDICT_STATE;
  terminal$ = new Subject<any>();
  formattedSig = null;
  selectedFromService = [];
  displayOrder = null;
  jest.useFakeTimers();
  jest.spyOn(console, 'error').mockImplementation((...a: any[]) => { L('console.error', String(a[0])); });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);

  const written = { text: '' };
  const textBase: any = {
    _fetLocked: true, _activeIndex: -1, latestExplanation: '', latestExplanationIndex: -1,
    formattedExplanations: {}, fetByIndex: new Map(), shouldDisplayExplanationSig: { set: (v: boolean) => L('sig.shouldDisplay.set', v) },
    formattedExplanationSig: () => (formattedSig === '__SAME__' ? written.text : formattedSig),
    formatExplanation: (q: any, idxs: number[], raw: string, i?: number) => `[${idxs.join(',')}|${q.options?.length}|${i}] ${raw}`,
    storeFormattedExplanation: (_i: number, text: string) => { written.text = text; },
    emitFormatted: (_i: number, text: string) => { written.text = text; },
    setExplanationText: (text: string) => { written.text = text; },
    unlockExplanation: () => undefined, lockExplanation: () => undefined, setIsExplanationTextDisplayed: () => undefined,
    setShouldDisplayExplanation: () => undefined, setResetComplete: () => undefined, updateFormattedExplanation: () => undefined
  };
  const quizStub: any = {
    quizId: 'qz',
    get questions() { return [question(S, Q_SINGLE, false)]; },
    getQuestionsInDisplayOrder: () => displayOrder ?? [question(S, Q_SINGLE, false)],
    getCurrentQuestionIndex: () => 0, currentQuestionIndex: 0, multipleAnswer: false
  };
  const evalStub: any = { multipleAnswer: false };

  TestBed.configureTestingModule({
    providers: [
      SharedOptionExplanationService,
      { provide: ExplanationTextService, useValue: rec('text', textBase) },
      { provide: QuizStateService, useValue: rec('quizState', { markUserInteracted: () => undefined, setDisplayState: () => undefined }) },
      { provide: QuizService, useValue: quizStub },
      { provide: QuizDataLoaderService, useValue: { getCanonicalQuestions: () => [question(S, Q_SINGLE, false), question(M, Q_MULTI, true)] } },
      { provide: QuizAnswerEvaluationService, useValue: evalStub },
      { provide: SelectedOptionService, useValue: { getSelectedOptionsForQuestion: () => selectedFromService } },
      {
        provide: QuestionVerdictService,
        useValue: {
          verdictFor: () => ({ ...verdict }),
          verdictForOption: () => null,
          get terminalVerdicts$() { return terminal$.asObservable(); }
        }
      }
    ]
  });
});

afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('SharedOptionExplanationService characterization', () => {
  const golden: Record<string, any> = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, 'utf8')) : {};
  const recorded: Record<string, any> = {};
  afterAll(() => { if (process.env['SOE_GOLDEN'] === 'write') writeFileSync(GOLDEN, JSON.stringify(recorded, null, 1) + '\n'); });

  it.each(scenarios.map((s) => [s.name, s] as const))('%s', (name, s) => {
    const svc = TestBed.inject(SharedOptionExplanationService);
    const result = s.run(svc);
    jest.advanceTimersByTime(100); // the verification animation frame
    const out = { result: sh(result ?? null), log: [...log] };
    recorded[name] = out;
    expect(out.log.filter((l) => /is not a function|Cannot read prop|undefined \(reading/.test(l))).toEqual([]);
    if (process.env['SOE_GOLDEN'] === 'write') return;
    expect(golden[name]).toBeDefined();
    expect(out).toEqual(golden[name]);
  });
});
