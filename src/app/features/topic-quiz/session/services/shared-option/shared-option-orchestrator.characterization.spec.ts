import { signal } from '@angular/core';

import { QuestionType } from '@shared/models';

import { SharedOptionOrchestratorService } from './shared-option-orchestrator.service';
import * as idx from './shared-option-indexing';
import * as feedbackState from './shared-option-feedback-state';
import * as render from './shared-option-render';
import { explanationEmitParams } from './shared-option-explanation-params';
import { OptionLockService } from '@features/topic-quiz/session/options/policy/option-lock.service';

/**
 * CHARACTERIZATION of SharedOptionOrchestratorService (Phase 0 of the SharedOptionComponent refactor). Every `run*` method is exercised with a host stub exactly as the
 * component calls it today; the later phases move the pure parts (question index, multi mode, disabled state, explanation emission) out of this service, and these same
 * stubs and expectations are then pointed at their new homes.
 */
const svc: any = Object.create(SharedOptionOrchestratorService.prototype); // the init steps are injected: tests set `svc.init`
const lock: OptionLockService = Object.create(OptionLockService.prototype); // the two decisions read no injected service
const sig = <T>(v: T) => signal<T>(v);

describe('runGetActiveQuestionIndex: which question am I on (precedence)', () => {
  const host = (over: any = {}) => ({
    questionIndex: () => null,
    currentQuestionIndex: undefined,
    resolvedQuestionIndex: null,
    quizService: {},
    ...over
  });

  it('the questionIndex input wins when it is a finite number (0 counts)', () => {
    expect(idx.getActiveQuestionIndex(host({ questionIndex: () => 0, currentQuestionIndex: 5 }) as any)).toBe(0);
    expect(idx.getActiveQuestionIndex(host({ questionIndex: () => 3 }) as any)).toBe(3);
  });

  it('then the currentQuestionIndex field, then the resolved index, then the quiz service, then 0', () => {
    expect(idx.getActiveQuestionIndex(host({ currentQuestionIndex: 4, resolvedQuestionIndex: 9 }) as any)).toBe(4);
    expect(idx.getActiveQuestionIndex(host({ resolvedQuestionIndex: 2, quizService: { currentQuestionIndex: 7 } }) as any)).toBe(2);
    expect(idx.getActiveQuestionIndex(host({ quizService: { getCurrentQuestionIndex: () => 6, currentQuestionIndex: 7 } }) as any)).toBe(6);
    expect(idx.getActiveQuestionIndex(host({ quizService: { currentQuestionIndex: 7 } }) as any)).toBe(7);
    expect(idx.getActiveQuestionIndex(host() as any)).toBe(0);
  });

  it('non-finite values are skipped at every step', () => {
    expect(idx.getActiveQuestionIndex(host({ questionIndex: () => NaN, currentQuestionIndex: Infinity, resolvedQuestionIndex: NaN, quizService: { currentQuestionIndex: NaN } }) as any)).toBe(0);
  });
});

describe('question-index helpers', () => {
  it('runResolveCurrentQuestionIndex floors and clamps the active index, and a non-finite one is 0', () => {
    const r = (a: number) => idx.resolveCurrentQuestionIndex({ getActiveQuestionIndex: () => a } as any);
    expect([r(2.9), r(-3), r(NaN), r(0)]).toEqual([2, 0, 0, 0]);
  });

  it('runNormalizeQuestionIndex: null for a non-number or non-finite, negatives become 0, fractions floor', () => {
    const n = (c: unknown) => idx.normalizeQuestionIndex(c);
    expect([n('1'), n(NaN), n(null), n(undefined), n(-5), n(2.7), n(0)]).toEqual([null, null, null, null, 0, 2, 0]);
  });

  it('runUpdateResolvedQuestionIndex stores the normalized index; a non-number (other than null) or a null result changes nothing', () => {
    const host: any = { resolvedQuestionIndex: 1, normalizeQuestionIndex: (c: unknown) => idx.normalizeQuestionIndex(c) };
    idx.updateResolvedQuestionIndex(host, 4.2);
    expect(host.resolvedQuestionIndex).toBe(4);
    idx.updateResolvedQuestionIndex(host, 'x');
    idx.updateResolvedQuestionIndex(host, null);
    idx.updateResolvedQuestionIndex(host, NaN);
    expect(host.resolvedQuestionIndex).toBe(4);
  });

  it('runInitializeQuestionIndex: input, then current field, then config idx, then quiz service, then 0; records it and updates the resolved index', () => {
    const run = (over: any) => {
      const host: any = { questionIndex: () => null, currentQuestionIndex: undefined, config: () => undefined, quizService: {}, lastProcessedQuestionIndex: -1, updateResolvedQuestionIndex: jest.fn(), ...over };
      svc.runInitializeQuestionIndex(host);
      return host;
    };
    expect(run({ questionIndex: () => 3, currentQuestionIndex: 9 }).lastProcessedQuestionIndex).toBe(3);
    expect(run({ currentQuestionIndex: 9 }).lastProcessedQuestionIndex).toBe(9);
    expect(run({ config: () => ({ idx: 5 }) }).lastProcessedQuestionIndex).toBe(5);
    expect(run({ quizService: { currentQuestionIndex: 8 } }).lastProcessedQuestionIndex).toBe(8);
    const h = run({});
    expect(h.lastProcessedQuestionIndex).toBe(0);
    expect(h.updateResolvedQuestionIndex).toHaveBeenCalledWith(0);
  });

  it('runGetQuestionAtDisplayIndex reads the shuffled list only when shuffle is on AND it has questions; otherwise the canonical list; null when absent', () => {
    const q = (t: string) => ({ questionText: t }) as any;
    const get = (qs: any, i = 1) => idx.getQuestionAtDisplayIndex({ quizService: qs } as any, i);
    expect(get({ isShuffleEnabled: () => true, shuffledQuestions: [q('s0'), q('s1')], questions: [q('c0'), q('c1')] })?.questionText).toBe('s1');
    expect(get({ isShuffleEnabled: () => false, shuffledQuestions: [q('s0'), q('s1')], questions: [q('c0'), q('c1')] })?.questionText).toBe('c1');
    expect(get({ isShuffleEnabled: () => true, shuffledQuestions: [], questions: [q('c0'), q('c1')] })?.questionText).toBe('c1');
    expect(get({ questions: [q('c0')] })).toBeNull();
    expect(get(undefined)).toBeNull();
  });
});

describe('runIsMultiMode: single versus multiple presentation', () => {
  const host = (question: any, extra: any = {}) => {
    const h: any = {
      getActiveQuestionIndex: () => 0,
      getQuestionAtDisplayIndex: () => question,
      currentQuestion: () => null,
      clickHandler: { detectMultiMode: jest.fn(() => 'detected') },
      type: 'single',
      config: () => ({ type: 'cfg' }),
      _isMultiModeCache: null,
      ...extra
    };
    return h;
  };

  it('a DECLARED multi-answer question is multi, a declared single or true/false is not; the click handler is not asked', () => {
    const multi = host({ type: QuestionType.MultipleAnswer });
    expect(idx.isMultiMode(multi)).toBe(true);
    expect(multi._isMultiModeCache).toBe(true);
    expect(multi.clickHandler.detectMultiMode).not.toHaveBeenCalled();
    expect(idx.isMultiMode(host({ type: QuestionType.SingleAnswer }))).toBe(false);
    expect(idx.isMultiMode(host({ type: QuestionType.TrueFalse }))).toBe(false);
  });

  it('an undeclared type falls back to the click handler (given the current question, the component type and the config type) and the result is cached', () => {
    const h = host({ questionText: 'x' });
    expect(idx.isMultiMode(h)).toBe('detected');
    expect(h.clickHandler.detectMultiMode).toHaveBeenCalledWith({ questionText: 'x' }, 'single', 'cfg');
    expect(h._isMultiModeCache).toBe('detected');
  });

  it('the question at the display index wins over the component current question', () => {
    const h = host(null, { currentQuestion: () => ({ type: QuestionType.MultipleAnswer }) });
    expect(idx.isMultiMode(h)).toBe(true);
  });
});

describe('disabled state, option classes and icons', () => {
  it('OptionLockService.computeDisabledState hands the click handler the option, the index and the exact context', () => {
    const computeDisabledState = jest.fn(() => 'verdict');
    const host: any = {
      clickHandler: { computeDisabledState }, currentQuestionIndex: 2, isMultiMode: true, forceDisableAll: () => false,
      disabledOptionsPerQuestion: new Map([[2, new Set([1])]]), lockedIncorrectOptionIds: new Set([7]), flashDisabledSet: new Set([3])
    };
    const option: any = { optionId: 1 };
    expect(lock.computeDisabledState(host, option, 4)).toBe('verdict');
    expect(computeDisabledState).toHaveBeenCalledWith(option, 4, {
      currentQuestionIndex: 2, isMultiMode: true, forceDisableAll: false,
      disabledOptionsPerQuestion: host.disabledOptionsPerQuestion, lockedIncorrectOptionIds: host.lockedIncorrectOptionIds, flashDisabledSet: host.flashDisabledSet
    });
  });

  it('OptionLockService.getOptionClasses asks the option service with the binding, its index, the highlight set, the flash set, the lock verdict and the timer flag', () => {
    const getOptionClasses = jest.fn(() => ({ a: true }));
    const host: any = { optionService: { getOptionClasses }, highlightedOptionIds: new Set([1]), flashDisabledSet: new Set([2]), isLocked: jest.fn(() => true), timerExpiredForQuestion: () => true };
    const binding: any = { index: 5 };
    expect(lock.getOptionClasses(host, binding)).toEqual({ a: true });
    expect(host.isLocked).toHaveBeenCalledWith(binding, 5);
    expect(getOptionClasses).toHaveBeenCalledWith(binding, 5, host.highlightedOptionIds, host.flashDisabledSet, true, true);
  });

  it('runShouldShowIcon: from the feedback config for the option key, or the legacy showIcon flag', () => {
    const host: any = { keyOf: (_o: any, i: number) => 'k' + i, feedbackConfigs: { k1: { showFeedback: true } } };
    expect(svc.runShouldShowIcon(host, {} as any, 1)).toBe(true);
    expect(svc.runShouldShowIcon(host, { showIcon: true } as any, 0)).toBe(true);
    expect(svc.runShouldShowIcon(host, {} as any, 0)).toBe(false);
  });

  it('runOnOptionInteraction: a disabled option swallows the click; a click on the native input is left to its own handler; anything else is a content click', () => {
    const mk = (disabled: boolean, tag: string) => ({
      host: { isDisabled: () => disabled, runOptionContentClick: jest.fn() } as any,
      event: { preventDefault: jest.fn(), stopPropagation: jest.fn(), target: { tagName: tag } } as any
    });
    let { host, event } = mk(true, 'DIV');
    svc.runOnOptionInteraction(host, {} as any, 0, event);
    expect([event.preventDefault, event.stopPropagation].map((f) => f.mock.calls.length)).toEqual([1, 1]);
    expect(host.runOptionContentClick).not.toHaveBeenCalled();
    ({ host, event } = mk(false, 'INPUT'));
    svc.runOnOptionInteraction(host, {} as any, 0, event);
    expect(host.runOptionContentClick).not.toHaveBeenCalled();
    ({ host, event } = mk(false, 'DIV'));
    svc.runOnOptionInteraction(host, { id: 1 } as any, 3, event);
    expect(host.runOptionContentClick).toHaveBeenCalledWith({ id: 1 }, 3, event);
  });
});

describe('explanation emission and feedback context', () => {
  it('explanationEmitParams reads the question context the explanation handler needs (quiz id defaults to "")', () => {
    const resolveAndEmitExplanation = jest.fn();
    const host: any = {
      explanationHandler: { resolveAndEmitExplanation }, getActiveQuestionIndex: () => 4, currentQuestion: () => ({ q: 1 }), quizId: () => undefined,
      optionBindings: () => ['b'], optionsToDisplay: ['o'], isMultiMode: true, getQuestionAtDisplayIndex: jest.fn(() => 'q-at')
    };
    const ctx: any = explanationEmitParams(host, 2);
    expect({ ...ctx, getQuestionAtDisplayIndex: undefined }).toEqual({
      questionIndex: 2, activeQuestionIndex: 4, currentQuestion: { q: 1 }, quizId: '', optionBindings: ['b'], optionsToDisplay: ['o'], isMultiMode: true, getQuestionAtDisplayIndex: undefined
    });
    expect(ctx.getQuestionAtDisplayIndex(9)).toBe('q-at');
    expect(host.getQuestionAtDisplayIndex).toHaveBeenCalledWith(9);
  });

  it('runBuildFeedbackContext snapshots the host fields the feedback service reads', () => {
    const host: any = {
      optionsToDisplay: ['o'], currentQuestion: () => ({ q: 1 }), type: 'multiple', selectedOptions: new Set([1]), optionBindings: () => ['b'], timerExpiredForQuestion: () => true,
      getActiveQuestionIndex: () => 3, showFeedbackForOption: { 1: true }, feedbackConfigs: { a: 1 }, lastFeedbackOptionId: 5, lastFeedbackQuestionIndex: 2,
      selectedOptionId: () => 9, isMultiMode: true, _feedbackDisplay: null, _multiSelectByQuestion: new Map(), _correctIndicesByQuestion: new Map()
    };
    const ctx = feedbackState.buildFeedbackContext(host);
    expect(Object.keys(ctx).sort()).toEqual([
      '_correctIndicesByQuestion', '_feedbackDisplay', '_multiSelectByQuestion', 'activeQuestionIndex', 'currentQuestion', 'feedbackConfigs', 'isMultiMode', 'lastFeedbackOptionId',
      'lastFeedbackQuestionIndex', 'optionBindings', 'optionsToDisplay', 'selectedOptionId', 'selectedOptions', 'showFeedbackForOption', 'timerExpiredForQuestion', 'type'
    ]);
    expect([ctx.type, ctx.activeQuestionIndex, ctx.selectedOptionId, ctx.timerExpiredForQuestion, ctx.isMultiMode]).toEqual(['multiple', 3, 9, true, true]);
  });
});

describe('render readiness', () => {
  const bindings = [{ option: { optionId: 1 } }, { option: { optionId: 2 } }] as any[];
  const host = (over: any = {}) => {
    const h: any = { form: {}, renderReady: sig(true), showOptions: sig(true), optionBindings: () => bindings, optionsToDisplay: [{}], renderReadyChange: { emit: jest.fn() }, ...over };
    return h;
  };

  it('runCanDisplayOptions needs a form, render ready, showOptions and a non-empty list of bindings that each carry an option', () => {
    expect(svc.runCanDisplayOptions(host())).toBe(true);
    expect(svc.runCanDisplayOptions(host({ form: null }))).toBe(false);
    expect(svc.runCanDisplayOptions(host({ renderReady: sig(false) }))).toBe(false);
    expect(svc.runCanDisplayOptions(host({ showOptions: sig(false) }))).toBe(false);
    expect(svc.runCanDisplayOptions(host({ optionBindings: () => [] }))).toBe(false);
    expect(svc.runCanDisplayOptions(host({ optionBindings: () => [{ option: null }] }))).toBe(false);
  });

  it('runCanShowOptions: true when displayable and render ready, else true as soon as there is a form and every binding has an option', () => {
    expect(svc.runCanShowOptions(host())).toBe(true);
    expect(svc.runCanShowOptions(host({ renderReady: sig(false) }))).toBe(true); // second branch
    expect(svc.runCanShowOptions(host({ optionBindings: () => [] }))).toBe(false);
    expect(svc.runCanShowOptions(host({ form: null, renderReady: sig(false) }))).toBe(false);
  });

  it('runMarkRenderReady flips render ready and announces it only when both bindings and options exist', () => {
    const h = host({ renderReady: sig(false) });
    render.markRenderReady(h, 'x');
    expect(h.renderReady()).toBe(true);
    expect(h.renderReadyChange.emit).toHaveBeenCalledWith(true);
    const none = host({ renderReady: sig(false), optionsToDisplay: [] });
    render.markRenderReady(none, 'x');
    expect(none.renderReady()).toBe(false);
    expect(none.renderReadyChange.emit).not.toHaveBeenCalled();
  });
});

describe('lifecycle sequencing and resets', () => {
  it('runOnInit calls the eight init steps in this order (the question-index step runs on the orchestrator itself)', () => {
    const calls: string[] = [];
    const initNames = ['resetStateForNewQuestion', 'subscribeToTimerExpiration', 'setupFallbackRendering', 'initializeConfiguration', 'initializeOptionDisplayWithFeedback', 'setupSubscriptions', 'subscribeToSelectionChanges'];
    const host: any = {};
    const local: any = Object.create(SharedOptionOrchestratorService.prototype);
    local.init = Object.fromEntries(initNames.map((n) => [n, (h: any) => { expect(h).toBe(host); calls.push(n); }]));
    local.runInitializeQuestionIndex = () => calls.push('initializeQuestionIndex');
    local.runOnInit(host);
    expect(calls).toEqual(['initializeQuestionIndex', ...initNames]);
  });

  it('runAfterViewInit marks the view ready, wires the rehydrate triggers, and builds bindings only when there are options but no bindings', () => {
    const run = (bindings: any[], options: any[]) => {
      const host: any = { viewReady: sig(false), optionBindings: () => bindings, optionsToDisplay: options, generateOptionBindings: jest.fn() };
      const local: any = Object.create(SharedOptionOrchestratorService.prototype);
      local.init = { setupRehydrateTriggers: jest.fn() };
      local.runAfterViewInit(host);
      host.setupRehydrateTriggers = local.init.setupRehydrateTriggers;
      return host;
    };
    const a = run([], [{}]);
    expect([a.viewReady(), a.setupRehydrateTriggers.mock.calls.length, a.generateOptionBindings.mock.calls.length]).toEqual([true, 1, 1]);
    expect(run([{}], [{}]).generateOptionBindings).not.toHaveBeenCalled();
    expect(run([], []).generateOptionBindings).not.toHaveBeenCalled();
  });

  it('runOnVisibilityChange only acts while the page is visible', () => {
    const click = { ensureOptionsToDisplay: jest.fn(), preserveOptionHighlighting: jest.fn() };
    const host: any = { cdRef: { markForCheck: jest.fn() } };
    const local: any = Object.create(SharedOptionOrchestratorService.prototype);
    local.click = click;
    const spy = jest.spyOn(document, 'visibilityState', 'get');
    spy.mockReturnValue('hidden');
    local.runOnVisibilityChange(host);
    expect(click.ensureOptionsToDisplay).not.toHaveBeenCalled();
    spy.mockReturnValue('visible');
    local.runOnVisibilityChange(host);
    expect([click.ensureOptionsToDisplay, click.preserveOptionHighlighting, host.cdRef.markForCheck].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
    spy.mockRestore();
  });

  it('runResetUIForNewQuestion clears the per-question UI state', () => {
    const host: any = {
      hasUserClicked: sig(true), optionBindingsInitialized: sig(true), highlightedOptionIds: new Set([1]), selectedOptionMap: new Map([[1, true]]), showFeedbackForOption: { 1: true },
      lastFeedbackOptionId: 4, lastSelectedOptionId: 5, selectedOptionHistory: [1], feedbackConfigs: { a: 1 }, lockedIncorrectOptionIds: new Set([2]), timerExpiredForQuestion: sig(true),
      _timerExpiryHandled: true, forceDisableAll: sig(true), timeoutCorrectOptionKeys: new Set(['k']), flashDisabledSet: new Set([3])
    };
    svc.runResetUIForNewQuestion(host);
    expect([host.hasUserClicked(), host.optionBindingsInitialized(), host.highlightedOptionIds.size, host.selectedOptionMap.size, host.showFeedbackForOption, host.lastFeedbackOptionId, host.lastSelectedOptionId, host.selectedOptionHistory, host.feedbackConfigs, host.lockedIncorrectOptionIds.size, host.timerExpiredForQuestion(), host._timerExpiryHandled, host.forceDisableAll(), host.timeoutCorrectOptionKeys.size, host.flashDisabledSet.size])
      .toEqual([false, false, 0, 0, {}, -1, -1, [], {}, 0, false, false, false, 0, 0]);
  });

  it('runInitializeOptionBindings builds once; with no options it un-initializes again', () => {
    const run = (initialized: boolean, options: any[]) => {
      const host: any = { optionBindingsInitialized: sig(initialized), optionsToDisplay: options, generateOptionBindings: jest.fn() };
      svc.runInitializeOptionBindings(host);
      return host;
    };
    expect(run(true, [{}]).generateOptionBindings).not.toHaveBeenCalled();
    const a = run(false, [{}]);
    expect([a.generateOptionBindings.mock.calls.length, a.optionBindingsInitialized()]).toEqual([1, true]);
    const b = run(false, []);
    expect([b.generateOptionBindings.mock.calls.length, b.optionBindingsInitialized()]).toEqual([0, false]);
  });

  it('runEnsureOptionIds replaces a missing, NaN or negative option id by its index', () => {
    const options: any[] = [{ optionId: 7 }, { optionId: null }, { optionId: -1 }, { optionId: 'x' }, { optionId: 0 }];
    svc.runEnsureOptionIds({ optionsToDisplay: options } as any);
    expect(options.map((o) => o.optionId)).toEqual([7, 1, 2, 3, 0]);
  });

  it('runFindBindingByOptionId matches by option id, or by position when the id is missing or negative', () => {
    const bindings: any[] = [{ option: { optionId: 10 } }, { option: { optionId: -1 } }, { option: {} }];
    const host: any = { optionBindings: () => bindings };
    expect(svc.runFindBindingByOptionId(host, 10)).toEqual({ b: bindings[0], i: 0 });
    expect(svc.runFindBindingByOptionId(host, 1)).toEqual({ b: bindings[1], i: 1 });
    expect(svc.runFindBindingByOptionId(host, 2)).toEqual({ b: bindings[2], i: 2 });
    expect(svc.runFindBindingByOptionId(host, 99)).toBeNull();
  });

  it('runDeferHighlightUpdate keeps at most one pending animation frame', () => {
    const cancel = jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const raf = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => { (raf as any).last = cb; return 42; });
    const host: any = { _pendingHighlightRAF: 7 };
    const cb = jest.fn();
    render.deferHighlightUpdate(host, cb);
    expect(cancel).toHaveBeenCalledWith(7);
    expect(host._pendingHighlightRAF).toBe(42);
    (raf as any).last(0);
    expect([host._pendingHighlightRAF, cb.mock.calls.length]).toEqual([null, 1]);
    cancel.mockRestore();
    raf.mockRestore();
  });

  it('runUpdateSelections applies the single-select click, refreshes the feedback map only while feedback is showing, and marks for check', () => {
    const run = (showing: boolean) => {
      const host: any = { optionSelectionUiService: { applySingleSelectClick: jest.fn() }, optionBindings: () => ['b'], selectedOptionHistory: [1], showFeedback: sig(showing), rebuildShowFeedbackMapFromBindings: jest.fn(), cdRef: { markForCheck: jest.fn() } };
      feedbackState.updateSelections(host, 5);
      return host;
    };
    const on = run(true);
    expect(on.optionSelectionUiService.applySingleSelectClick).toHaveBeenCalledWith(['b'], 5, [1]);
    expect([on.rebuildShowFeedbackMapFromBindings.mock.calls.length, on.cdRef.markForCheck.mock.calls.length]).toEqual([1, 1]);
    expect(run(false).rebuildShowFeedbackMapFromBindings).not.toHaveBeenCalled();
  });
});
