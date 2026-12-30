import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

import { OptionLockStateService } from '@features/topic-quiz/session/state/option-lock-state.service';
import { ExplanationTextService } from '@features/topic-quiz/session/services/explanation/explanation-text.service';
import { FeedbackService } from '@features/topic-quiz/session/services/feedback/feedback.service';
import { OptionBindingFactoryService } from './option-binding-factory.service';
import { OptionClickHandlerService } from './option-click-handler.service';
import { OptionService } from '@features/topic-quiz/session/options/view/option.service';
import { QuestionResolutionService } from './question-resolution.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import { QuizAnswerEvaluationService } from '@features/topic-quiz/session/data/quiz-answer-evaluation.service';
import { SharedOptionBindingService } from './shared-option-binding.service';
import { IDLE_VERDICT_STATE } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import { SK_SEL_Q } from '@shared/constants/session-keys';
import { norm } from '@shared/utils/text-norm';

/**
 * CHARACTERIZATION of SharedOptionBindingService (the safety net for its split).
 *
 * Each scenario drives one public entry (rehydrateUiFromState, generateOptionBindings, synchronizeOptionBindings, setOptionBindingsIfChanged, buildSharedOptionConfig,
 * getInlineFeedbackConfig, getOptionBindings, syncSelectedFlags, force-disable, markRenderReady) with every collaborator replaced by a stub that RECORDS each call in
 * order. The log plus the final component and binding state is compared with `shared-option-binding.golden.json`, recorded from the UNREFACTORED service
 * (`SOB_GOLDEN=write`). Never regenerate it to make a failing test pass: a diff here is a behaviour change.
 */

const GOLDEN = join(__dirname, 'shared-option-binding.golden.json');
const Q_MULTI = 'When is creating a custom attribute directive a good choice?';
const Q_SINGLE = 'What does the async pipe do?';
const M = ['reuse DOM behavior', 'encapsulate cross-cutting behavior', 'keep repeated logic in one place', 'display a new section of UI'];
const S = ['subscribes and unwraps', 'declares a route', 'creates a module', 'compiles a template'];

let log: string[];
let verdict: QuestionVerdictState;
let resolution: any;
let savedFromService: any[];
let isMultiQuestion: boolean;

const short = (v: any, depth = 0): any => {
  if (v === undefined) return '~undef';
  if (typeof v === 'function') return '~fn';
  if (v instanceof Set) return { set: [...v].map((x) => short(x, depth + 1)) };
  if (v instanceof Map) return { map: [...v.entries()].map((x) => short(x, depth + 1)) };
  if (Array.isArray(v)) return v.map((x) => short(x, depth + 1));
  if (v && typeof v === 'object') {
    if (depth > 4) return '~deep';
    const o: any = {};
    for (const k of Object.keys(v).sort()) {
      if (k === 'cdRef' || k === 'clickService') continue;
      o[k] = short(v[k], depth + 1);
    }
    return o;
  }
  return v;
};
const L = (name: string, ...args: any[]) => log.push(name + '(' + args.map((a) => JSON.stringify(short(a))).join(', ') + ')');
const rec = (svc: string, fns: Record<string, any>) =>
  new Proxy(fns, {
    get(t, p, r) {
      if (typeof p !== 'string' || p === 'then' || p === 'ngOnDestroy' || p.startsWith('ɵ')) return Reflect.get(t, p, r);
      const v = Reflect.get(t, p, r);
      if (typeof v === 'function') return (...a: any[]) => { L(svc + '.' + p, ...a); return v(...a); };
      if (v !== undefined) return v;
      return (...a: any[]) => { L(svc + '.' + p + '[unstubbed]', ...a); return undefined; };
    }
  });

const state = (patch: Partial<QuestionVerdictState>): QuestionVerdictState => ({ ...IDLE_VERDICT_STATE, ...patch } as QuestionVerdictState);
const sv = (pairs: [string, boolean][]) => new Map(pairs.map(([t, c]) => [norm(t), c] as [string, boolean]));

function makeComp(texts: string[], correct: number[], picked: number[], over: any = {}) {
  const opts = texts.map((text, i) => ({ optionId: i + 1, text, correct: correct.includes(i), active: true }));
  let bindings: any[] = [];
  let rendered = false;
  const comp: any = {
    optionsToDisplay: opts.map((o) => ({ ...o })),
    optionBindings: Object.assign(() => bindings, { set: (n: any[]) => { bindings = n; L('comp.optionBindings.set', n.map((b) => ({ i: b.index, sel: b.isSelected, dis: b.disabled, chk: b.checked, cor: b.isCorrect, hl: b.highlight, o: { sel: b.option?.selected, hl: b.option?.highlight, ic: b.option?.showIcon, cor: b.option?.correct, act: b.option?.active, fb: b.option?.feedback } }))); } }),
    _multiSelectByQuestion: new Map<number, Set<number>>(),
    _feedbackDisplay: null,
    showFeedbackForOption: {},
    feedbackConfigs: {},
    showFeedback: Object.assign(() => false, { set: (v: boolean) => L('comp.showFeedback.set', v) }),
    forceDisableAll: signal(false),
    renderReady: null as any,
    showOptions: { set: (v: boolean) => L('comp.showOptions.set', v) },
    selectedOption: () => null,
    correctMessage: () => 'correct',
    selectedOptionIndex: () => -1,
    markRenderReady: (r: string) => L('comp.markRenderReady', r),
    keyOf: (o: any, i: number) => String(o?.optionId ?? i),
    selectedOptionMap: new Map<number, boolean>(),
    selectedOptionHistory: [] as number[],
    getQuestionAtDisplayIndex: () => null,
    renderReadyChange: { emit: (v: boolean) => L('comp.renderReadyChange.emit', v) },
    optionBindingsQuestionIndex: { set: (v: number) => L('comp.optionBindingsQuestionIndex.set', v) },
    cdRef: { markForCheck: () => L('comp.cdRef.markForCheck'), detectChanges: () => L('comp.cdRef.detectChanges') },
    clickService: { updateBindingSnapshots: () => L('comp.clickService.updateBindingSnapshots') },
    currentQuestionIndex: 0,
    currentQuestion: () => ({ questionText: texts === M ? Q_MULTI : Q_SINGLE, options: opts }),
    hasUserClicked: () => false,
    freezeOptionBindings: () => false,
    resolveCurrentQuestionIndex: () => 0,
    getActiveQuestionIndex: () => 0,
    resolveInteractionType: () => (texts === M ? 'multiple' : 'single'),
    computeDisabledState: () => false,
    shouldResetBackground: () => false,
    highlightCorrectAfterIncorrect: () => false,
    timerExpiredForQuestion: () => false,
    rebuildShowFeedbackMapFromBindings: () => L('comp.rebuildShowFeedbackMapFromBindings'),
    rehydrateUiFromState: (r: string) => L('comp.rehydrateUiFromState', r),
    handleOptionClick: () => undefined,
    isMultiMode: () => texts === M,
    type: () => (texts === M ? 'multiple' : 'single'),
    ...over
  };
  comp.renderReady = Object.assign(() => rendered, { set: (v: boolean) => { rendered = v; L('comp.renderReady.set', v); } });
  return { comp, opts, picked };
}

/** Bindings the way the factory would build them (kept simple: the service decides what to do with them). */
function bind(comp: any, picked: number[]) {
  const b = comp.optionsToDisplay.map((o: any, i: number) => ({
    option: { ...o },
    index: i,
    isSelected: picked.includes(i),
    isCorrect: false,
    checked: picked.includes(i),
    disabled: false,
    highlight: false,
    appHighlightInputType: 'radio',
    type: 'single'
  }));
  comp.optionBindings.set(b);
  log.length = 0; // the setup is not part of the scenario
}

function finalState(comp: any) {
  return short({
    bindings: comp.optionBindings().map((b: any) => ({ i: b.index, sel: b.isSelected, chk: b.checked, dis: b.disabled, cor: b.isCorrect, hl: b.highlight, css: b.cssClasses, o: { sel: b.option?.selected, hl: b.option?.highlight, ic: b.option?.showIcon, cor: b.option?.correct, act: b.option?.active, fb: b.option?.feedback } })),
    options: comp.optionsToDisplay.map((o: any) => ({ id: o.optionId, sel: o.selected, hl: o.highlight, ic: o.showIcon, act: o.active, cor: o.correct })),
    multiSelect: comp._multiSelectByQuestion,
    feedbackDisplay: comp._feedbackDisplay,
    showFeedbackForOption: comp.showFeedbackForOption,
    feedbackConfigs: comp.feedbackConfigs,
    forceDisableAll: comp.forceDisableAll?.(),
    session: Object.keys(sessionStorage).sort().map((k) => [k, sessionStorage.getItem(k)])
  });
}

interface Scenario { name: string; run: () => any }
const scenarios: Scenario[] = [];
const add = (name: string, run: () => any) => scenarios.push({ name, run });

const saved = (texts: string[], idxs: number[], extra: any = {}) => idxs.map((i) => ({ optionId: i + 1, text: texts[i], selected: true, highlight: true, showIcon: true, questionIndex: 0, displayIndex: i, ...extra }));

/** rehydrate: the user's picks come back from the selection service (the refresh path), the stored selection key, or the earned verdict. */
function rehydrate(name: string, o: { multi: boolean; picked: number[]; from: 'service' | 'storage' | 'verdict'; savedOverride?: any[]; res?: any; v?: Partial<QuestionVerdictState>; click?: boolean; frozen?: boolean; hasRevisit?: boolean }) {
  add('rehydrate: ' + name, () => {
    const texts = o.multi ? M : S;
    const correct = o.multi ? [0, 1, 2] : [1];
    const { comp } = makeComp(texts, correct, o.picked, { hasUserClicked: () => !!o.click, freezeOptionBindings: () => !!o.frozen });
    isMultiQuestion = o.multi;
    resolution = { fullyResolvedCorrect: false, isMultiAnswer: o.multi, dot: 'pending', ...(o.res || {}) };
    verdict = state(o.v || {});
    const sel = o.savedOverride ?? saved(texts, o.picked, o.multi ? {} : {});
    savedFromService = o.from === 'service' ? sel : [];
    if (o.from === 'storage') sessionStorage.setItem(SK_SEL_Q + 0, JSON.stringify(sel));
    bind(comp, o.from === 'verdict' ? [] : o.picked);
    (TestBed.inject(SelectedOptionService) as any).__hasRevisit = !!o.hasRevisit;
    TestBed.inject(SharedOptionBindingService).rehydrateUiFromState(comp, 'characterization');
    return comp;
  });
}

const vs = (texts: string[], correctIdx: number[], wrongIdx: number[]) => sv([...correctIdx.map((i) => [texts[i], true] as [string, boolean]), ...wrongIdx.map((i) => [texts[i], false] as [string, boolean])]);

rehydrate('single, correct pick restored from the service (perfect)', { multi: false, picked: [1], from: 'service', res: { fullyResolvedCorrect: true }, v: { phase: 'resolved', isResolvedCorrect: true, correctOptionTexts: [S[1]], selectedOptionTexts: [S[1]], selectedVerdicts: vs(S, [1], []) } });
rehydrate('single, wrong pick restored from the service', { multi: false, picked: [0], from: 'service', v: { phase: 'incomplete', selectedOptionTexts: [S[0]], selectedVerdicts: vs(S, [], [0]) } });
rehydrate('single, restored from storage', { multi: false, picked: [2], from: 'storage', v: { phase: 'incomplete', selectedOptionTexts: [S[2]], selectedVerdicts: vs(S, [], [2]) } });
rehydrate('multi, partial correct picks from the service', { multi: true, picked: [0, 1], from: 'service', v: { phase: 'incomplete', selectedOptionTexts: [M[0], M[1]], selectedVerdicts: vs(M, [0, 1], []) } });
rehydrate('multi, fully answered (perfect) from the service', { multi: true, picked: [0, 1, 2], from: 'service', res: { fullyResolvedCorrect: true }, v: { phase: 'resolved', isResolvedCorrect: true, correctOptionTexts: M.slice(0, 3), selectedOptionTexts: M.slice(0, 3), selectedVerdicts: vs(M, [0, 1, 2], []) } });
rehydrate('multi, a wrong pick among the picks', { multi: true, picked: [3, 0], from: 'service', v: { phase: 'incomplete', selectedOptionTexts: [M[3], M[0]], selectedVerdicts: vs(M, [0], [3]) } });
rehydrate('earned verdict, multi resolved perfect', { multi: true, picked: [], from: 'verdict', v: { phase: 'resolved', isResolvedCorrect: true, correctOptionTexts: M.slice(0, 3), selectedOptionTexts: M.slice(0, 3), selectedVerdicts: vs(M, [0, 1, 2], []) } });
rehydrate('earned verdict, multi resolved with a wrong pick', { multi: true, picked: [], from: 'verdict', v: { phase: 'resolved', isResolvedCorrect: true, correctOptionTexts: M.slice(0, 3), selectedOptionTexts: M, selectedVerdicts: vs(M, [0, 1, 2], [3]) } });
rehydrate('earned verdict, multi partial', { multi: true, picked: [], from: 'verdict', v: { phase: 'incomplete', selectedOptionTexts: [M[0], M[1]], selectedVerdicts: vs(M, [0, 1], []) } });
rehydrate('earned verdict, multi partial with a revisit snapshot of other picks', { multi: true, picked: [], from: 'verdict', hasRevisit: true, v: { phase: 'incomplete', selectedOptionTexts: [M[0]], selectedVerdicts: vs(M, [0], []) } });
rehydrate('earned verdict, multi expired', { multi: true, picked: [], from: 'verdict', v: { phase: 'expired', correctOptionTexts: M.slice(0, 3), selectedOptionTexts: [M[0], M[3]], selectedVerdicts: vs(M, [0], [3]) } });
rehydrate('earned verdict, single wrong pick', { multi: false, picked: [], from: 'verdict', v: { phase: 'incomplete', selectedOptionTexts: [S[0]], selectedVerdicts: vs(S, [], [0]) } });
rehydrate('earned verdict, single resolved correct', { multi: false, picked: [], from: 'verdict', res: { fullyResolvedCorrect: true }, v: { phase: 'resolved', isResolvedCorrect: true, correctOptionTexts: [S[1]], selectedOptionTexts: [S[1]], selectedVerdicts: vs(S, [1], []) } });
rehydrate('earned verdict, single expired', { multi: false, picked: [], from: 'verdict', v: { phase: 'expired', correctOptionTexts: [S[1]], selectedOptionTexts: [S[0]], selectedVerdicts: vs(S, [], [0]) } });
rehydrate('no selections at all', { multi: false, picked: [], from: 'service' });
rehydrate('the user already clicked (no rehydrate)', { multi: false, picked: [1], from: 'service', click: true });
rehydrate('bindings frozen (no rehydrate)', { multi: false, picked: [1], from: 'service', frozen: true });
rehydrate('saved selection for another question is ignored', { multi: false, picked: [1], from: 'service', savedOverride: saved(S, [1], { questionIndex: 3 }) });
rehydrate('saved selection matched by option id only', { multi: false, picked: [1], from: 'service', savedOverride: [{ optionId: 2, text: '', selected: true, highlight: true, showIcon: true }] });

// generation / synchronisation
add('generate: fresh question', () => {
  const { comp } = makeComp(S, [1], []);
  verdict = state({}); resolution = { fullyResolvedCorrect: false, isMultiAnswer: false };
  savedFromService = [];
  TestBed.inject(SharedOptionBindingService).generateOptionBindings(comp);
  return comp;
});
add('generate: user already clicked with bindings present (no-op)', () => {
  const { comp } = makeComp(S, [1], [1], { hasUserClicked: () => true });
  bind(comp, [1]);
  TestBed.inject(SharedOptionBindingService).generateOptionBindings(comp);
  return comp;
});
add('generate: revisit of a resolved question', () => {
  const { comp } = makeComp(M, [0, 1, 2], [0, 1, 2]);
  resolution = { fullyResolvedCorrect: true, isMultiAnswer: true, dot: 'correct' };
  verdict = state({ phase: 'resolved', isResolvedCorrect: true, correctOptionTexts: M.slice(0, 3), selectedOptionTexts: M.slice(0, 3), selectedVerdicts: vs(M, [0, 1, 2], []) });
  savedFromService = saved(M, [0, 1, 2]);
  TestBed.inject(SharedOptionBindingService).generateOptionBindings(comp);
  return comp;
});
add('synchronize: no options, nothing selected', () => {
  const { comp } = makeComp(S, [1], [], { optionsToDisplay: [] });
  bind(comp, []);
  TestBed.inject(SharedOptionBindingService).synchronizeOptionBindings(comp);
  return comp;
});
add('synchronize: options present', () => {
  const { comp } = makeComp(S, [1], []);
  verdict = state({}); resolution = { fullyResolvedCorrect: false, isMultiAnswer: false };
  TestBed.inject(SharedOptionBindingService).synchronizeOptionBindings(comp);
  return comp;
});
add('setOptionBindingsIfChanged: new ids', () => {
  const { comp, opts } = makeComp(S, [1], []);
  verdict = state({}); resolution = { fullyResolvedCorrect: false, isMultiAnswer: false };
  TestBed.inject(SharedOptionBindingService).setOptionBindingsIfChanged(comp, opts as any);
  return comp;
});
add('setOptionBindingsIfChanged: same ids (no change)', () => {
  const { comp, opts } = makeComp(S, [1], []);
  bind(comp, []);
  TestBed.inject(SharedOptionBindingService).setOptionBindingsIfChanged(comp, opts as any);
  return comp;
});

// config / feedback
add('buildSharedOptionConfig: single', () => {
  const { comp } = makeComp(S, [1], [1]);
  bind(comp, [1]);
  const cfg = TestBed.inject(SharedOptionBindingService).buildSharedOptionConfig(comp, comp.optionBindings()[1], 1);
  L('result', cfg);
  return comp;
});
add('buildSharedOptionConfig: multi with a selection', () => {
  const { comp } = makeComp(M, [0, 1, 2], [0]);
  bind(comp, [0]);
  const cfg = TestBed.inject(SharedOptionBindingService).buildSharedOptionConfig(comp, comp.optionBindings()[0], 0);
  L('result', cfg);
  return comp;
});
add('getInlineFeedbackConfig: anchored feedback display', () => {
  const { comp } = makeComp(S, [1], [0]);
  bind(comp, [0]);
  comp._feedbackDisplay = { idx: 0, optionId: 1, config: { showFeedback: true, feedback: 'No', idx: 0, selectedOption: comp.optionsToDisplay[0], options: comp.optionsToDisplay, question: null, correctMessage: '', isCorrect: false } };
  L('result', TestBed.inject(SharedOptionBindingService).getInlineFeedbackConfig(comp, comp.optionBindings()[0], 0));
  return comp;
});
add('getInlineFeedbackConfig: no anchor', () => {
  const { comp } = makeComp(S, [1], []);
  bind(comp, []);
  L('result', TestBed.inject(SharedOptionBindingService).getInlineFeedbackConfig(comp, comp.optionBindings()[2], 2));
  return comp;
});
add('getInlineFeedbackConfig: timer expired', () => {
  const { comp } = makeComp(S, [1], [], { timerExpiredForQuestion: () => true });
  bind(comp, []);
  L('result', TestBed.inject(SharedOptionBindingService).getInlineFeedbackConfig(comp, comp.optionBindings()[1], 1));
  return comp;
});
add('getOptionBindings: radio and checkbox', () => {
  const s = makeComp(S, [1], []);
  const m = makeComp(M, [0, 1, 2], []);
  const svc = TestBed.inject(SharedOptionBindingService);
  L('single', svc.getOptionBindings(s.comp, s.opts[1] as any, 1));
  L('multi', svc.getOptionBindings(m.comp, m.opts[0] as any, 0));
  return s.comp;
});

// flags and locks
add('syncSelectedFlags: picked options flagged', () => {
  const { comp } = makeComp(M, [0, 1, 2], [0, 2]);
  bind(comp, [0, 2]);
  (TestBed.inject(SelectedOptionService) as any).__selected = saved(M, [0, 2]);
  TestBed.inject(SharedOptionBindingService).syncSelectedFlags(comp);
  return comp;
});
add('forceDisableAllOptions then clear', () => {
  const { comp } = makeComp(S, [1], []);
  bind(comp, []);
  const svc = TestBed.inject(SharedOptionBindingService);
  svc.forceDisableAllOptions(comp);
  L('after force', comp.forceDisableAll());
  svc.clearForceDisableAllOptions(comp);
  return comp;
});
add('markRenderReady: ready and not ready', () => {
  const a = makeComp(S, [1], [], { optionsToDisplay: [] });
  bind(a.comp, []);
  const svc = TestBed.inject(SharedOptionBindingService);
  svc.markRenderReady(a.comp);
  const b = makeComp(S, [1], []);
  bind(b.comp, []);
  svc.markRenderReady(b.comp);
  return b.comp;
});

beforeAll(() => {
  if (typeof (globalThis as any).structuredClone !== 'function') (globalThis as any).structuredClone = (v: any) => JSON.parse(JSON.stringify(v));
});

beforeEach(() => {
  sessionStorage.clear();
  log = [];
  verdict = IDLE_VERDICT_STATE;
  resolution = { fullyResolvedCorrect: false, isMultiAnswer: false, dot: 'pending' };
  savedFromService = [];
  isMultiQuestion = false;
  jest.spyOn(console, 'error').mockImplementation((...a: any[]) => { L('console.error', String(a[0]), a[1] instanceof Error ? a[1].message : '~'); });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'debug').mockImplementation(() => undefined);

  const quizStub: any = {
    quizId: 'directives',
    get questions() { return [{ questionText: isMultiQuestion ? Q_MULTI : Q_SINGLE, options: [] }]; },
    getQuestionsInDisplayOrder: () => [{ questionText: isMultiQuestion ? Q_MULTI : Q_SINGLE, options: [] }],
    shuffledQuestions: [],
    isShuffleEnabled: () => false,
    getCurrentQuestionIndex: () => 0,
    currentQuestionIndex: 0,
    resolveActiveQuestionIndex: () => 0,
    totalQuestions: () => 1,
    multipleAnswer: false,
    isMultiAnswerComplete: () => false,
    isQuestionResolved: () => false
  };
  const selStub: any = {
    __selected: undefined as any,
    __hasRevisit: false,
    getSelectedOptionsForQuestion: () => (selStub.__selected ?? savedFromService),
    hasRevisitDisplay: () => selStub.__hasRevisit,
    captureRevisitDisplay: () => undefined,
    setSelectedOptionsForQuestion: () => undefined,
    selectedOptionsMap: new Map(),
    isQuestionLocked: () => false,
    getRevisitDisplay: () => [],
    uiSelectedTextsForQuestion: () => new Set<string>()
  };

  TestBed.configureTestingModule({
    providers: [
      SharedOptionBindingService,
      { provide: OptionClickHandlerService, useValue: rec('clickHandler', { resolveCorrectIndices: (_q: any, _i: number, multi: boolean) => ({ correctIndices: multi ? [0, 1, 2] : [1], isMultiple: multi }), computeMultiAnswerClickState: () => ({ correctCount: 3, selectedCorrect: 1 }), generateMultiAnswerFeedbackText: () => 'multi feedback' }) },
      { provide: QuizAnswerEvaluationService, useValue: rec('answerEvaluation', { isMultiAnswer: () => isMultiQuestion, resolveIsMulti: () => isMultiQuestion }) },
      { provide: ExplanationTextService, useValue: rec('explanation', { latestExplanation: '', latestExplanationIndex: -1 }) },
      { provide: FeedbackService, useValue: rec('feedback', { buildFeedbackMessage: () => 'fb', setCorrectMessage: () => 'cm', generateFeedbackForOptions: () => 'fo' }) },
      {
        provide: OptionBindingFactoryService,
        useValue: rec('factory', {
          createBindings: (ctx: any) => { const opts = ctx?.optionsToDisplay ?? []; return opts.map((o: any, i: number) => ({ option: { ...o }, index: i, isSelected: false, checked: false, disabled: false, highlight: false, isCorrect: false, appHighlightInputType: isMultiQuestion ? 'checkbox' : 'radio', type: isMultiQuestion ? 'multiple' : 'single' })); }
        })
      },
      { provide: OptionService, useValue: rec('optionService', { keyOf: (o: any, i: number) => `${o?.optionId ?? i}` }) },
      { provide: QuestionResolutionService, useValue: rec('resolution', { resolveQuestionState: () => resolution }) },
      { provide: QuizService, useValue: quizStub },
      { provide: SelectedOptionService, useValue: rec('selected', selStub) },
      { provide: OptionLockStateService, useValue: rec('lock', { unlockQuestion: () => undefined, unlockAllOptionsForQuestion: () => undefined, isQuestionLocked: () => false }) },
      { provide: SelectionMessageService, useValue: rec('selMsg', { computeFinalMessage: () => ({ content: 'msg' }), pushMessage: () => undefined, isCompletedInSession: () => false }) },
      {
        provide: QuestionVerdictService,
        useValue: {
          verdictFor: () => ({ ...verdict }),
          verdictForOption: (_q: string, _t: string, text: string) => { const j = verdict.selectedVerdicts?.get(norm(text)); return typeof j === 'boolean' ? j : null; }
        }
      }
    ]
  });
});

afterEach(() => { jest.restoreAllMocks(); });

describe('SharedOptionBindingService characterization', () => {
  const golden: Record<string, any> = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, 'utf8')) : {};
  const recorded: Record<string, any> = {};

  afterAll(() => {
    if (process.env['SOB_GOLDEN'] === 'write') writeFileSync(GOLDEN, JSON.stringify(recorded, null, 1) + '\n');
  });

  it.each(scenarios.map((s) => [s.name, s] as const))('%s', (name, s) => {
    // the binding service now calls its own rehydrate instead of the component forwarder; the rehydrate SCENARIOS run it for real, every other scenario records the call as it always did
    if (!name.startsWith('rehydrate:')) jest.spyOn(TestBed.inject(SharedOptionBindingService), 'rehydrateUiFromState').mockImplementation((_c: any, r: string) => { L('comp.rehydrateUiFromState', r); });
    const comp = s.run();
    const out = { log: [...log], state: finalState(comp) };
    recorded[name] = out;
    expect(out.log.filter((l: string) => /is not a function|Cannot read prop|undefined \(reading/.test(l))).toEqual([]);
    if (process.env['SOB_GOLDEN'] === 'write') return;
    expect(golden[name]).toBeDefined();
    expect(out).toEqual(golden[name]);
  });
});

// Compile-time guard: the real component must satisfy the host roles the service now declares.
import type { SharedOptionComponent } from '@features/topic-quiz/session/components/question/answer/shared-option-component/shared-option.component';
import type { BindingHost } from './binding/binding-host';
export const _hostIsSatisfiedByTheComponent: (c: SharedOptionComponent) => BindingHost = (c) => c;
