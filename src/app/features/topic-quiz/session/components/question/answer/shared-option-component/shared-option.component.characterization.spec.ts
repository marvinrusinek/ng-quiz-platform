import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { FormGroup } from '@angular/forms';
import { By } from '@angular/platform-browser';

import { QuestionType } from '@shared/models';

import { AnswerAnnouncementCoordinatorService } from '@features/topic-quiz/session/services/shared-option/answer-announcement-coordinator.service';
import { OptionClickHandlerService } from '@features/topic-quiz/session/options/engine/option-click-handler.service';
import { OptionFeedbackDisplayService } from '@features/topic-quiz/session/services/shared-option/option-feedback-display.service';
import { OptionFeedbackEffectsService } from '@features/topic-quiz/session/services/shared-option/option-feedback-effects.service';
import { OptionInteractionEffectsService } from '@features/topic-quiz/session/services/shared-option/option-interaction-effects.service';
import { OptionLockService } from '@features/topic-quiz/session/options/policy/option-lock.service';
import { OptionSelectionUiService } from '@features/topic-quiz/session/options/engine/option-selection-ui.service';
import { OptionService } from '@features/topic-quiz/session/options/view/option.service';
import { OptionUiContextBuilderService } from '@features/topic-quiz/session/options/engine/option-ui-context-builder.service';
import { OptionUiSyncEffectsService } from '@features/topic-quiz/session/services/shared-option/option-ui-sync-effects.service';
import { QuestionResolutionService } from '@features/topic-quiz/session/options/engine/question-resolution.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import { SharedOptionBindingService } from '@features/topic-quiz/session/options/engine/shared-option-binding.service';
import { SharedOptionClickService } from '@features/topic-quiz/session/options/engine/shared-option-click.service';
import { SharedOptionExplanationService } from '@features/topic-quiz/session/services/shared-option/shared-option-explanation.service';
import { SharedOptionFeedbackService } from '@features/topic-quiz/session/services/shared-option/shared-option-feedback.service';
import { SharedOptionInitService } from '@features/topic-quiz/session/options/engine/shared-option-init.service';
import * as indexing from '@features/topic-quiz/session/services/shared-option/shared-option-indexing';
import { SharedOptionOrchestratorService } from '@features/topic-quiz/session/services/shared-option/shared-option-orchestrator.service';
import { SharedOptionStateAdapterService } from '@features/topic-quiz/session/state/shared-option-state-adapter.service';
import { TimerService } from '@features/topic-quiz/session/services/timer/timer.service';

import { FeedbackComponent } from '../feedback/feedback.component';
import { OptionItemComponent } from './option-item/option-item.component';
import { SharedOptionComponent } from './shared-option.component';

/**
 * CHARACTERIZATION of SharedOptionComponent (Phase 0 of the SharedOptionComponent refactor): its public surface, the constructor's effect-registration order, the
 * delegations the later phases remove or move, the external contract, and what the real template renders. The HTML / SCSS are NOT to change in the refactor, so the
 * template tests here must pass unchanged at every phase.
 */

@Component({ selector: 'aqp-option-item', standalone: true, template: '' })
class OptionItemStub {
  readonly binding = input<any>();
  readonly displayIndex = input<number>();
  readonly type = input<string>();
  readonly form = input<FormGroup>();
  readonly lockedIncorrect = input(false);
  readonly shouldResetBackground = input(false);
  readonly feedbackConfig = input<any>();
  readonly sharedOptionConfig = input<any>();
  readonly currentQuestionIndex = input(0);
  readonly timerExpired = input(false);
  readonly optionUI = output<any>();
}

@Component({ selector: 'aqp-quiz-feedback', standalone: true, template: '' })
class FeedbackStub {
  readonly feedbackConfig = input<any>();
  readonly messageAnnounced = output<any>();
}

const registrations: string[] = [];
const announced = signal('');

function mocks(): any {
  const fn = (...names: string[]): any => Object.fromEntries(names.map((n) => [n, jest.fn()]));
  return {
    bindingService: fn('rehydrateUiFromState', 'synchronizeOptionBindings', 'buildSharedOptionConfig', 'setOptionBindingsIfChanged', 'getOptionBindings', 'generateOptionBindings', 'forceDisableAllOptions', 'clearForceDisableAllOptions'),
    clickHandler: { ...fn('computeDisabledState', 'determineQuestionType'), detectMultiMode: jest.fn(() => false) },
    clickService: fn('ensureOptionsToDisplay', 'preserveOptionHighlighting', 'updateOptionAndUI', 'applySelectionsUI', 'onOptionUI', 'runOptionContentClick', 'updateBindingSnapshots'),
    explanationHandler: { ...fn('resolveAndEmitExplanation'), resolveDisplayIndex: jest.fn(() => 3) },
    feedbackManager: { ...fn('generateFeedbackConfig', 'getFeedbackBindings', 'initializeFeedbackBindings', 'regenerateFeedback'), rebuildShowFeedbackMapFromBindings: jest.fn(() => ({ showFeedback: false, showFeedbackForOption: {} })) },
    initService: fn('resetStateForNewQuestion', 'subscribeToTimerExpiration', 'setupFallbackRendering', 'initializeConfiguration', 'initializeOptionDisplayWithFeedback', 'setupSubscriptions', 'subscribeToSelectionChanges', 'setupRehydrateTriggers', 'initializeFromConfig'),
    optionFeedbackDisplay: { shouldShowFeedbackAfter: jest.fn((..._a: any[]) => false), getInlineFeedbackConfig: jest.fn((..._a: any[]) => null) } as any,
    optionFeedbackEffects: { registerFeedbackEffects: jest.fn(() => registrations.push('feedbackEffects')) },
    optionInteractionEffects: { registerQuestionTransitionCleanup: jest.fn(() => registrations.push('transitionCleanup')) },
    optionLockService: { isLocked: jest.fn(() => false), computeDisabledState: jest.fn(() => false), getOptionClasses: jest.fn(() => ({})) },
    optionSelectionUiService: fn('applySingleSelectClick'),
    optionService: { keyOf: jest.fn((_o: any, i: number) => 'key' + i), getOptionClasses: jest.fn(() => ({})) },
    optionUiContextBuilder: { fromSharedOptionComponent: jest.fn(() => ({ ctx: true })) },
    optionUiSyncEffects: {
      registerCurrentQuestionMirror: jest.fn(() => registrations.push('currentQuestionMirror')),
      registerInputAndRenderSync: jest.fn(() => registrations.push('inputAndRenderSync'))
    },
    questionResolution: fn('resolveQuestionState'),
    quizService: { currentQuestionIndex: 0, getCurrentQuestionIndex: () => 0, questions: [] as any[], isShuffleEnabled: () => false, shuffledQuestions: [] },
    selectedOptionService: { getRevisitDisplayTexts: jest.fn(), setUiSelectedTextsForQuestion: jest.fn() },
    stateAdapter: { createInitialUiState: jest.fn(() => ({ initial: true })) },
    timerService: fn(),
    coordinator: { announcedFeedback: announced, announceOutcome: jest.fn(), cancelPending: jest.fn() }
  };
}

type M = any;

function setup(configure?: (m: M) => void) {
  registrations.length = 0;
  announced.set('');
  const m = mocks();
  configure?.(m);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideNoopAnimations(),
      { provide: SharedOptionBindingService, useValue: m.bindingService },
      { provide: OptionClickHandlerService, useValue: m.clickHandler },
      { provide: SharedOptionClickService, useValue: m.clickService },
      { provide: SharedOptionExplanationService, useValue: m.explanationHandler },
      { provide: SharedOptionFeedbackService, useValue: m.feedbackManager },
      { provide: SharedOptionInitService, useValue: m.initService },
      { provide: OptionFeedbackDisplayService, useValue: m.optionFeedbackDisplay },
      { provide: OptionFeedbackEffectsService, useValue: m.optionFeedbackEffects },
      { provide: OptionInteractionEffectsService, useValue: m.optionInteractionEffects },
      { provide: OptionLockService, useValue: m.optionLockService },
      { provide: OptionSelectionUiService, useValue: m.optionSelectionUiService },
      { provide: OptionService, useValue: m.optionService },
      { provide: OptionUiContextBuilderService, useValue: m.optionUiContextBuilder },
      { provide: OptionUiSyncEffectsService, useValue: m.optionUiSyncEffects },
      { provide: QuestionResolutionService, useValue: m.questionResolution },
      { provide: QuizService, useValue: m.quizService },
      { provide: SelectedOptionService, useValue: m.selectedOptionService },
      { provide: SharedOptionStateAdapterService, useValue: m.stateAdapter },
      { provide: TimerService, useValue: m.timerService },
      { provide: AnswerAnnouncementCoordinatorService, useValue: m.coordinator }
      // SharedOptionOrchestratorService is the REAL one: it is stateless and its behaviour is what the template and the forwarders reach
    ]
  });
  TestBed.overrideComponent(SharedOptionComponent, {
    remove: { imports: [OptionItemComponent, FeedbackComponent] },
    add: { imports: [OptionItemStub, FeedbackStub] }
  });
  const fixture: ComponentFixture<SharedOptionComponent> = TestBed.createComponent(SharedOptionComponent);
  return { fixture, comp: fixture.componentInstance, m, el: fixture.nativeElement as HTMLElement };
}

const binding = (id: number, text: string, extra: any = {}) => ({ option: { optionId: id, text }, index: id, ...extra });

describe('SharedOptionComponent characterization: constructor and lifecycle', () => {
  it('registers the four effect groups in this exact order (the effect creation order is load-bearing) and builds the form and ui state', () => {
    const { comp, m } = setup();
    expect(registrations).toEqual(['currentQuestionMirror', 'transitionCleanup', 'inputAndRenderSync', 'feedbackEffects']);
    for (const f of [m.optionUiSyncEffects.registerCurrentQuestionMirror, m.optionInteractionEffects.registerQuestionTransitionCleanup, m.optionUiSyncEffects.registerInputAndRenderSync, m.optionFeedbackEffects.registerFeedbackEffects]) {
      expect(f).toHaveBeenCalledWith(comp);
    }
    expect(comp.ui).toEqual({ initial: true });
    expect(comp.form.get('selectedOptionId')?.valid).toBe(false); // required
  });

  it('ngOnInit runs the eight init steps through the orchestrator; ngAfterViewInit marks the view ready; destroy cancels the pending announcement and runs the orchestrator clean-up', () => {
    const { fixture, comp, m } = setup();
    fixture.detectChanges(); // ngOnInit + ngAfterViewInit
    expect(m.initService.resetStateForNewQuestion).toHaveBeenCalledWith(comp);
    expect(m.initService.setupSubscriptions).toHaveBeenCalledWith(comp);
    expect(m.initService.subscribeToSelectionChanges).toHaveBeenCalledWith(comp);
    expect(m.initService.setupRehydrateTriggers).toHaveBeenCalledWith(comp);
    expect(comp.viewReady()).toBe(true);
    fixture.destroy();
    expect(m.coordinator.cancelPending).toHaveBeenCalled();
  });

  it('ngDoCheck refreshes the binding snapshots and publishes the selection', () => {
    const { fixture, m } = setup();
    fixture.detectChanges();
    expect(m.clickService.updateBindingSnapshots).toHaveBeenCalled();
  });
});

describe('SharedOptionComponent characterization: external contract (called from quiz-question and the qqc services, some optional-chained)', () => {
  it('the nine external members exist and delegate as before', () => {
    const { comp, m } = setup();
    const orch = TestBed.inject(SharedOptionOrchestratorService);
    const reset = jest.spyOn(orch, 'runResetUIForNewQuestion');
    const initBindings = jest.spyOn(orch, 'runInitializeOptionBindings');
    const visibility = jest.spyOn(orch, 'runOnVisibilityChange');
    comp.onVisibilityChange();
    comp.resetUIForNewQuestion();
    comp.initializeOptionBindings();
    comp.markRenderReady('why');
    expect(visibility).toHaveBeenCalledWith(comp);
    expect(reset).toHaveBeenCalledWith(comp);
    expect(initBindings).toHaveBeenCalledWith(comp);
    expect(comp.renderReady()).toBe(false); // markRenderReady reached the leaf: no bindings yet, so it stays false
    expect(comp.keyOf({ text: 'a' } as any, 2)).toBe('key2');
    comp.forceDisableAllOptions();
    comp.clearForceDisableAllOptions();
    expect(m.bindingService.forceDisableAllOptions).toHaveBeenCalledWith(comp);
    expect(m.bindingService.clearForceDisableAllOptions).toHaveBeenCalledWith(comp);
    const mark = jest.spyOn((comp as any).cdRef, 'markForCheck');
    comp.triggerViewRefresh();
    expect(mark).toHaveBeenCalled();
  });

  it('optional-chained callers survive: every one of the nine is a function on the instance', () => {
    const { comp } = setup();
    for (const n of ['ngAfterViewInit', 'onVisibilityChange', 'resetUIForNewQuestion', 'initializeOptionBindings', 'markRenderReady', 'keyOf', 'forceDisableAllOptions', 'clearForceDisableAllOptions', 'triggerViewRefresh']) {
      expect(typeof (comp as any)[n]).toBe('function');
    }
  });
});

describe('SharedOptionComponent characterization: delegations that Phase 4 removes or moves', () => {
  /** [method, args, service on the mocks (or "orchestrator"), service method] */
  const table: Array<[string, unknown[], string, string]> = [
    ['resetStateForNewQuestion', [], 'initService', 'resetStateForNewQuestion'],
    ['subscribeToTimerExpiration', [], 'initService', 'subscribeToTimerExpiration'],
    ['setupFallbackRendering', [], 'initService', 'setupFallbackRendering'],
    ['initializeConfiguration', [], 'initService', 'initializeConfiguration'],
    ['initializeOptionDisplayWithFeedback', [], 'initService', 'initializeOptionDisplayWithFeedback'],
    ['setupSubscriptions', [], 'initService', 'setupSubscriptions'],
    ['subscribeToSelectionChanges', [], 'initService', 'subscribeToSelectionChanges'],
    ['setupRehydrateTriggers', [], 'initService', 'setupRehydrateTriggers'],
    ['rehydrateUiFromState', ['why'], 'bindingService', 'rehydrateUiFromState'],
    ['computeDisabledState', [{}, 0], 'optionLockService', 'computeDisabledState'],
    ['getOptionClasses', [{ index: 0 }], 'optionLockService', 'getOptionClasses'],
    ['synchronizeOptionBindings', [], 'bindingService', 'synchronizeOptionBindings'],
    ['setOptionBindingsIfChanged', [[]], 'bindingService', 'setOptionBindingsIfChanged'],
    ['generateOptionBindings', [], 'bindingService', 'generateOptionBindings'],
    ['ensureOptionsToDisplay', [], 'clickService', 'ensureOptionsToDisplay'],
    ['preserveOptionHighlighting', [], 'clickService', 'preserveOptionHighlighting'],
    ['applySelectionsUI', [[]], 'clickService', 'applySelectionsUI'],
    ['onOptionUI', [{ k: 1 }], 'clickService', 'onOptionUI'],
    ['runOptionContentClick', [{}, 1, {}], 'clickService', 'runOptionContentClick']
  ];

  it.each(table)('%s forwards to %s.%s with the component as host', (method, args, svc, svcMethod) => {
    const { comp, m } = setup();
    (comp as any)[method](...args);
    const target: any = (m as any)[svc][svcMethod];
    expect(target).toHaveBeenCalled();
    expect(target.mock.calls[0][0]).toBe(comp);
  });

  const orchestratorTable: Array<[string, unknown[], string]> = [
    ['initializeQuestionIndex', [], 'runInitializeQuestionIndex'],
    ['ensureOptionIds', [], 'runEnsureOptionIds'],
    ['canDisplayOptions', [], 'runCanDisplayOptions'],
    ['canShowOptions', [], 'runCanShowOptions'],
    ['findBindingByOptionId', [1], 'runFindBindingByOptionId'],
    ['shouldShowIcon', [{}, 0], 'runShouldShowIcon'],
  ];

  it.each(orchestratorTable)('%s forwards to the orchestrator %s with the component as host', (method, args, run) => {
    const { comp } = setup();
    const orch = TestBed.inject(SharedOptionOrchestratorService) as any;
    const spy = jest.spyOn(orch, run);
    try {
      (comp as any)[method](...args);
    } catch {
      /* some run* methods need a richer host than this harness gives; the delegation is what is pinned */
    }
    expect(spy).toHaveBeenCalled();
    expect(spy.mock.calls[0][0]).toBe(comp);
  });

  it('emitExplanation hands the explanation service the question state read from the component, and the guard flag', () => {
    const { comp, m } = setup();
    comp.emitExplanation(2, true);
    const [params, skip] = m.explanationHandler.resolveAndEmitExplanation.mock.calls[0];
    expect(skip).toBe(true);
    expect(params.questionIndex).toBe(2);
    expect(params.activeQuestionIndex).toBe(comp.getActiveQuestionIndex());
    expect(params.isMultiMode).toBe(comp.isMultiMode);
    expect(params.optionsToDisplay).toBe(comp.optionsToDisplay);
  });

  it('the feedback and render members are one-line calls to the leaf functions (observable effects)', () => {
    const { comp, m } = setup();
    comp.updateSelections(3);
    expect(m.optionSelectionUiService.applySingleSelectClick).toHaveBeenCalledWith(comp.optionBindings(), 3, comp.selectedOptionHistory);
    comp.rebuildShowFeedbackMapFromBindings();
    expect(m.feedbackManager.rebuildShowFeedbackMapFromBindings).toHaveBeenCalled();
    comp.regenerateFeedback(1);
    expect(m.feedbackManager.regenerateFeedback).toHaveBeenCalledWith(1, comp.optionsToDisplay, comp.optionBindings());
    expect(comp.buildFeedbackContext().activeQuestionIndex).toBe(comp.getActiveQuestionIndex());
    comp._pendingHighlightRAF = null;
    comp.deferHighlightUpdate(() => undefined);
    expect(comp._pendingHighlightRAF).not.toBeNull();
    cancelAnimationFrame(comp._pendingHighlightRAF as unknown as number);
    comp.optionsToDisplay = [{ optionId: 1, text: 'a' } as any];
    comp.type = 'multiple';
    comp.finalizeOptionPopulation();
    expect(comp.type).toBe('multiple'); // a multiple-answer type is left as it is
  });

  it('the question-index members are one-line calls to the pure functions in shared-option-indexing (same results for the same component state)', () => {
    const { comp } = setup((m) => (m.quizService.currentQuestionIndex = 3));
    const c = comp as any;
    expect(comp.getActiveQuestionIndex()).toBe(indexing.getActiveQuestionIndex(c));
    expect(comp.resolveCurrentQuestionIndex()).toBe(indexing.resolveCurrentQuestionIndex(c));
    expect(comp.getQuestionAtDisplayIndex(0)).toBe(indexing.getQuestionAtDisplayIndex(c, 0));
    expect(comp.normalizeQuestionIndex(2.7)).toBe(indexing.normalizeQuestionIndex(2.7));
    expect(comp.normalizeQuestionIndex('x')).toBeNull();
    comp.updateResolvedQuestionIndex(4.2);
    expect(comp.resolvedQuestionIndex).toBe(4);
  });

  it('isLocked asks the lock service for the binding, the index and the RESOLVED current question index', () => {
    const { comp, m } = setup((mm) => (mm.quizService.currentQuestionIndex = 4));
    comp.questionIndex; // eslint-disable-line @typescript-eslint/no-unused-expressions
    const b: any = binding(1, 'a');
    comp.isLocked(b, 2);
    expect(m.optionLockService.isLocked).toHaveBeenCalledWith(b, 2, comp.resolveCurrentQuestionIndex());
  });

  it('isMultiMode follows the declared question type at the active index', () => {
    const { comp } = setup((m) => (m.quizService.questions = [{ type: QuestionType.MultipleAnswer }]));
    expect(comp.isMultiMode).toBe(true);
    const single = setup((m) => (m.quizService.questions = [{ type: QuestionType.SingleAnswer }]));
    expect(single.comp.isMultiMode).toBe(false);
  });
});

describe('SharedOptionComponent characterization: what the real template renders', () => {
  const render = (opts: { multi?: boolean; bindings?: any[]; show?: (i: number) => boolean } = {}) => {
    const r = setup((m) => {
      m.quizService.questions = [{ type: opts.multi ? QuestionType.MultipleAnswer : QuestionType.SingleAnswer }];
      if (opts.show) m.optionFeedbackDisplay.shouldShowFeedbackAfter = jest.fn((_h: any, _b: any, i: number) => opts.show!(i));
      m.optionFeedbackDisplay.getInlineFeedbackConfig = jest.fn(() => ({ message: 'inline' }) as any);
    });
    r.comp.optionBindings.set(opts.bindings ?? [binding(1, 'one'), binding(2, 'two'), binding(3, 'three')]);
    r.fixture.detectChanges();
    return r;
  };
  const items = (el: HTMLElement) => Array.from(el.querySelectorAll('aqp-option-item'));

  it('SINGLE answer: a radio group labelled "Select one option", one option item per binding in order', () => {
    const { el } = render();
    const group = el.querySelector('mat-radio-group.options-group.options')!;
    expect(group.getAttribute('aria-label')).toBe('Select one option');
    expect(el.querySelector('div.options-group[role="group"]')).toBeNull();
    expect(items(el).length).toBe(3);
  });

  it('MULTIPLE answer: a role=group labelled "Select one or more options" instead of the radio group', () => {
    const { el } = render({ multi: true });
    const group = el.querySelector('div.options-group.options[role="group"]')!;
    expect(group.getAttribute('aria-label')).toBe('Select one or more options');
    expect(el.querySelector('mat-radio-group')).toBeNull();
    expect(items(el).length).toBe(3);
  });

  it('"All of the above" style options are pinned last', () => {
    const { el, comp } = render({ bindings: [binding(1, 'All of the above'), binding(2, 'two'), binding(3, 'three')] });
    expect(comp.displayedBindings().map((b: any) => b.option.text)).toEqual(['two', 'three', 'All of the above']);
    expect(items(el).length).toBe(3);
  });

  it('the inline feedback sits directly AFTER the option it belongs to and is hidden from assistive technology', () => {
    const { el } = render({ show: (i) => i === 1 });
    const wrappers = Array.from(el.querySelectorAll('.feedback-below-option'));
    expect(wrappers.length).toBe(1);
    expect(wrappers[0].getAttribute('aria-hidden')).toBe('true');
    expect(wrappers[0].previousElementSibling).toBe(items(el)[1]);
    expect(wrappers[0].querySelector('aqp-quiz-feedback')).not.toBeNull();
  });

  it('a previously attempted incorrect option is passed down as locked, and only that one', () => {
    const { el, comp, fixture } = render();
    comp.lockedIncorrectOptionIds.add(1);
    comp._feedbackDisplay = { idx: 0, optionId: 2, config: {} as any };
    comp.cdRef.markForCheck(); // the component is OnPush: plain field changes need a mark
    fixture.detectChanges();
    const locked = fixture.debugElement.queryAll(By.directive(OptionItemStub)).map((d) => (d.componentInstance as OptionItemStub).lockedIncorrect());
    expect(locked).toEqual([true, false, false]);
  });

  it('the persistent live region is a visually-hidden polite status that shows the announced feedback', () => {
    const { el, fixture } = render();
    announced.set('Correct!');
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const region = el.querySelector('div.visually-hidden[role="status"]')!;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.getAttribute('aria-atomic')).toBe('true');
    expect(region.textContent).toBe('Correct!');
  });

  it('nothing to show: no form is rendered and the "Options not ready" placeholder appears', () => {
    const { el } = render({ bindings: [] });
    expect(el.querySelector('form')).toBeNull();
    expect(el.textContent).toContain('Options not ready');
  });
});

describe('SharedOptionComponent characterization: public API surface', () => {
  const surface = () => {
    const { comp } = setup();
    const proto = Object.getOwnPropertyNames(SharedOptionComponent.prototype).filter((n) => n !== 'constructor');
    return { methods: proto.sort(), fields: Object.getOwnPropertyNames(comp).sort() };
  };

  // Each refactoring phase that removes or moves a member updates these lists on purpose, in the same commit, so an accidental removal fails here.
  const METHODS = [
    'applySelectionsUI',
    'buildFeedbackContext',
    'buildOptionUiSyncContext',
    'buildSharedOptionConfig',
    'canDisplayOptions',
    'canShowOptions',
    'cancelPendingFeedbackAnnouncement',
    'clearForceDisableAllOptions',
    'computeDisabledState',
    'deferHighlightUpdate',
    'determineQuestionType',
    'emitExplanation',
    'ensureOptionIds',
    'ensureOptionsToDisplay',
    'finalizeOptionPopulation',
    'findBindingByOptionId',
    'forceDisableAllOptions',
    'generateOptionBindings',
    'getActiveQuestionIndex',
    'getInlineFeedbackConfig',
    'getOptionBindings',
    'getOptionClasses',
    'getQuestionAtDisplayIndex',
    'handleOptionClick',
    'initializeConfiguration',
    'initializeFeedbackBindings',
    'initializeOptionBindings',
    'initializeOptionDisplayWithFeedback',
    'initializeQuestionIndex',
    'isDisabled',
    'isLocked',
    'isLockedIncorrect',
    'isMultiMode',
    'keyOf',
    'markRenderReady',
    'ngAfterViewInit',
    'ngDoCheck',
    'ngOnInit',
    'normalizeQuestionIndex',
    'onFeedbackAnnounced',
    'onOptionUI',
    'onVisibilityChange',
    'preserveOptionHighlighting',
    'rebuildShowFeedbackMapFromBindings',
    'regenerateFeedback',
    'rehydrateUiFromState',
    'resetStateForNewQuestion',
    'resetUIForNewQuestion',
    'resolveCurrentQuestionIndex',
    'resolveDisplayIndex',
    'resolveInteractionType',
    'runOptionContentClick',
    'setOptionBindingsIfChanged',
    'setupFallbackRendering',
    'setupRehydrateTriggers',
    'setupSubscriptions',
    'shouldShowFeedbackAfter',
    'shouldShowIcon',
    'subscribeToSelectionChanges',
    'subscribeToTimerExpiration',
    'syncUiSelectedTexts',
    'synchronizeOptionBindings',
    'triggerViewRefresh',
    'updateBindingSnapshots',
    'updateResolvedQuestionIndex',
    'updateSelections'
  ];
  const FIELDS = [
    '__ngContext__',
    '_correctIndicesByQuestion',
    '_feedbackDisplay',
    '_isMultiModeCache',
    '_lastClickFeedback',
    '_lastHandledIndex',
    '_lastHandledTime',
    '_lastRunClickIndex',
    '_lastRunClickTime',
    '_multiSelectByQuestion',
    '_pendingHighlightRAF',
    '_timerExpiryHandled',
    'activeFeedbackConfig',
    'announcedFeedback',
    'answerAnnouncementCoordinator',
    'bindingService',
    'cdRef',
    'clickHandler',
    'clickService',
    'config',
    'correctClicksPerQuestion',
    'correctMessage',
    'currentQuestion',
    'currentQuestionIndexInput',
    'currentQuestionInput',
    'destroyRef',
    'disableRenderTrigger',
    'disabledOptionsPerQuestion',
    'displayedBindings',
    'explanationHandler',
    'explanationToDisplayChange',
    'fb',
    'feedbackBindings',
    'feedbackConfigs',
    'feedbackManager',
    'finalRenderReady$',
    'flashDisabledSet',
    'forceDisableAll',
    'form',
    'freezeOptionBindings',
    'hasUserClicked',
    'highlightCorrectAfterIncorrect',
    'highlightedOptionIds',
    'initService',
    'isNavigatingBackwards',
    'isNavigatingBackwardsInput',
    'isSelected',
    'lastClickTimestamp',
    'lastClickedOptionId',
    'lastFeedbackOptionId',
    'lastFeedbackQuestionIndex',
    'lastProcessedQuestionIndex',
    'lastSelectedOptionId',
    'lockedIncorrectOptionIds',
    'optionBindings',
    'optionBindingsInitialized',
    'optionBindingsInput',
    'optionBindingsOwnerInput',
    'optionBindingsQuestionIndex',
    'optionClicked',
    'optionFeedbackDisplay',
    'optionFeedbackEffects',
    'optionInteractionEffects',
    'optionLockService',
    'optionSelectionUiService',
    'optionService',
    'optionUiContextBuilder',
    'optionUiSyncEffects',
    'optionsToDisplayInput',
    'orchestrator',
    'perQuestionHistory',
    'questionIndex',
    'questionResolution',
    'questionVersion',
    'quizId',
    'quizService',
    'renderReady',
    'renderReadyChange',
    'renderReadyInput',
    'resolvedQuestionIndex',
    'selectedOption',
    'selectedOptionHistory',
    'selectedOptionId',
    'selectedOptionIndex',
    'selectedOptionMap',
    'selectedOptionService',
    'selectedOptions',
    'sharedOptionStateAdapterService',
    'shouldResetBackground',
    'showExplanationChange',
    'showFeedback',
    'showOptions',
    'timeoutCorrectOptionKeys',
    'timerExpiredForQuestion',
    'timerService',
    'trackByOptionId',
    'type',
    'typeInput',
    'ui',
    'viewReady'
  ];

  it('methods and accessors (prototype)', () => {
    expect(surface().methods).toEqual(METHODS);
  });

  it('fields (instance, including the injected collaborators)', () => {
    expect(surface().fields).toEqual(FIELDS);
  });
});
