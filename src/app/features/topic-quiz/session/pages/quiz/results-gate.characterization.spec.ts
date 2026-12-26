import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { NEVER, of } from 'rxjs';

import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizNavigationService } from '@features/topic-quiz/session/flow/quiz-navigation.service';
import { QuizProgressionService } from '@features/topic-quiz/session/flow/quiz-progression.service';
import { QuizSetupService } from '@features/topic-quiz/session/flow/quiz-setup.service';
import {
  SelectionMessageService,
  SHOW_RESULTS_MSG
} from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { writeResultsReachedMarker } from '@features/topic-quiz/session/state/results-reached-marker';
import { SK_RESULTS_REACHED_ATTEMPT } from '@shared/constants/session-keys';
import { QuizComponent } from './quiz.component';

/**
 * CHARACTERIZATION of the Results gate: when Show Results is VISIBLE, when it is ENABLED, what clicking it does (the finalization guard and the
 * arguments handed to the navigation service), and how the "Please click the Show Results button." message is restored after a return from
 * Results. Written against QuizComponent's own members before the extraction and re-run unchanged afterwards. The gate's rules already live in
 * results-visibility.ts and results-reached-marker.ts; what is pinned here is the WIRING: which reads happen, in which order, and what is
 * deliberately not reactive.
 */

const QUIZ = 'rxjs';
const TEXTS = ['Q one', 'Q two', 'Q three'];
const ATTEMPT = 'attempt-1';

function verdict(phase: string, selected: string[], correct: boolean | null): QuestionVerdictState {
  return {
    phase,
    selectedOptionTexts: selected,
    selectedVerdicts: new Map(),
    remainingCorrectCount: null,
    correctOptionTexts: [],
    explanation: null,
    isResolvedCorrect: correct
  } as unknown as QuestionVerdictState;
}

interface World {
  questions: { questionText: string }[];
  serviceQuizId: string;
  blocking: boolean;
  verdicts: Map<string, QuestionVerdictState>;
  states: ReturnType<typeof signal<ReadonlyMap<string, QuestionVerdictState>>>;
  finish: jest.Mock;
  forceMsg: jest.Mock;
  setServiceIndex: jest.Mock;
  message: ReturnType<typeof signal<string>>;
  serviceIndex: number;
}

let fx: ComponentFixture<QuizComponent>;
function mount() {
  const perf = performance as unknown as { getEntriesByType?: () => unknown[] };
  perf.getEntriesByType ??= () => [];
  const w: World = {
    questions: TEXTS.map((questionText) => ({ questionText })),
    serviceQuizId: QUIZ,
    blocking: false,
    verdicts: new Map(),
    states: signal<ReadonlyMap<string, QuestionVerdictState>>(new Map()),
    finish: jest.fn(),
    forceMsg: jest.fn(),
    setServiceIndex: jest.fn(),
    message: signal(''),
    serviceIndex: 0
  };
  const lenient = <T extends object>(known: T): T =>
    new Proxy(known, {
      get: (t, p) => {
        if (p in t) return (t as Record<PropertyKey, unknown>)[p];
        if (p === 'then') return undefined;
        return jest.fn();
      }
    });
  const quizService = {
    get quizId() {
      return w.serviceQuizId;
    },
    get questions() {
      return w.questions;
    },
    shuffledQuestions: [],
    isShuffleEnabled: () => false,
    questionsSig: signal(w.questions),
    questions$: NEVER,
    quizReset$: NEVER,
    currentQuestionIndex$: NEVER,
    selectedQuizSig: signal(null),
    getQuestionsInDisplayOrder: () => w.questions,
    getCurrentQuizId: () => w.serviceQuizId,
    getCurrentQuestionIndex: () => w.serviceIndex,
    setCurrentQuestionIndex: (i: number) => {
      w.serviceIndex = i;
      w.setServiceIndex(i);
    },
    getCurrentAttemptId: () => ATTEMPT
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideNoopAnimations(),
      provideRouter([]),
      { provide: QuizService, useValue: lenient(quizService) },
      {
        provide: QuestionVerdictService,
        useValue: lenient({
          states: w.states,
          verdictFor: (q: string, t: string) => w.verdicts.get(`${q}|${t}`) ?? verdict('idle', [], null),
          hasBlockingVerdicts: () => w.blocking,
          hasFailedVerdicts: () => false
        })
      },
      { provide: QuizNavigationService, useValue: lenient({ finishAttemptAndGoToResults: w.finish, directEntryIndexSig: signal(null) }) },
      {
        provide: QuizSetupService,
        useValue: {
          wireConstructor: jest.fn(),
          runOnInit: jest.fn(async () => undefined),
          runAfterViewInit: jest.fn(async () => undefined),
          runOnDestroy: jest.fn(),
          runOnGlobalKey: jest.fn(async () => undefined),
          advanceQuestion: jest.fn(async () => undefined)
        }
      },
      {
        provide: SelectionMessageService,
        useValue: lenient({ selectionMessageSig: w.message, isCompletedInSession: () => true, forceNextButtonMessage: w.forceMsg })
      },
      { provide: QuizProgressionService, useValue: { getFurthestUnlocked: jest.fn().mockReturnValue(1), unlockThrough: jest.fn(), clear: jest.fn() } },
      { provide: MatDialog, useValue: { open: jest.fn(() => ({ afterClosed: () => of(true) })) } }
    ]
  });
  TestBed.overrideComponent(QuizComponent, { set: { imports: [], schemas: [NO_ERRORS_SCHEMA], template: '' } });
  fx = TestBed.createComponent(QuizComponent);
  const component = fx.componentInstance;
  component.totalQuestions.set(TEXTS.length);
  component.quizId.set(QUIZ);
  const state = TestBed.inject(QuizStateService);
  const publish = () => w.states.set(new Map(w.verdicts));
  return { w, component, state, publish };
}

/** Gives the CURRENT question (index 0 unless moved) a verified answer, so the final-question policy lets Results through. */
const answerCurrent = (m: ReturnType<typeof mount>, text = 'Q one') => {
  m.w.verdicts.set(`${QUIZ}|${text}`, verdict('resolved', ['a'], true));
  m.publish();
};
const setUrl = (path: string) => window.history.pushState({}, '', path);
const flush = () => fx.detectChanges();

describe('results gate (QuizComponent)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    setUrl('/quiz/question/rxjs/1');
  });
  afterEach(() => setUrl('/'));

  describe('visible: shouldShowResultsButton', () => {
    it('is false before the last question, however it was answered', () => {
      const { w, component, publish } = mount();
      w.verdicts.set(`${QUIZ}|Q one`, verdict('resolved', ['a'], true));
      publish();
      component.currentQuestionIndex.set(0);
      expect(component.shouldShowResultsButton).toBe(false);
    });

    it('on the last question it needs ITS OWN backend-verified answer (resolved, incomplete or expired); idle or checking keep it hidden', () => {
      setUrl('/quiz/question/rxjs/3');
      const { w, component, publish } = mount();
      component.currentQuestionIndex.set(2);
      expect(component.shouldShowResultsButton).toBe(false);
      w.verdicts.set(`${QUIZ}|Q three`, verdict('checking', ['a'], null));
      publish();
      expect(component.shouldShowResultsButton).toBe(false);
      w.verdicts.set(`${QUIZ}|Q three`, verdict('resolved', ['a'], false));
      publish();
      expect(component.shouldShowResultsButton).toBe(true);
    });

    it('a Results marker for this attempt shows it on the last question with no verdict at all (the return from Results)', () => {
      setUrl('/quiz/question/rxjs/3');
      const { component } = mount();
      component.currentQuestionIndex.set(0); // a rebuilt component can still read the stale 0; the URL is authoritative
      expect(component.shouldShowResultsButton).toBe(false);
      writeResultsReachedMarker(QUIZ, () => ATTEMPT);
      expect(component.shouldShowResultsButton).toBe(true);
    });

    it('a marker of another attempt or quiz is ignored, and a marker never shows it before the last question', () => {
      setUrl('/quiz/question/rxjs/3');
      const { component } = mount();
      sessionStorage.setItem(SK_RESULTS_REACHED_ATTEMPT, `${QUIZ}|other-attempt`);
      expect(component.shouldShowResultsButton).toBe(false);
      writeResultsReachedMarker(QUIZ, () => ATTEMPT);
      setUrl('/quiz/question/rxjs/2');
      component.currentQuestionIndex.set(1);
      expect(component.shouldShowResultsButton).toBe(false);
    });

    it('the active quiz id falls back from the component id to the service id (a marker written under the service id still matches)', () => {
      setUrl('/quiz/question/rxjs/3');
      const { component } = mount();
      component.quizId.set('');
      writeResultsReachedMarker(QUIZ, () => ATTEMPT);
      expect(component.shouldShowResultsButton).toBe(true);
    });
  });

  describe('enabled and the finalization guard', () => {
    it('resultsButtonEnabled is false while any check is in flight or failed', () => {
      const m = mount();
      const { w, component } = m;
      answerCurrent(m);
      expect(component.resultsButtonEnabled).toBe(true);
      w.blocking = true;
      expect(component.resultsButtonEnabled).toBe(false);
    });

    it('a blocked finalization does nothing: no flag, no navigation', () => {
      const { w, component } = mount();
      w.blocking = true;
      component.advanceToResults();
      expect(component.navigatingToResults()).toBe(false);
      expect(w.finish).not.toHaveBeenCalled();
    });

    it('an eligible click sets the flag and finalizes once, with the component quiz id', () => {
      const m = mount();
      const { w, component } = m;
      component.currentQuestionIndex.set(2);
      answerCurrent(m, 'Q three');
      component.advanceToResults();
      expect(component.navigatingToResults()).toBe(true);
      expect(w.finish).toHaveBeenCalledTimes(1);
      const args = w.finish.mock.calls[0][0];
      expect(args.currentQuestionIndex).toBe(2);
      expect(args.finalizeQuizId).toBe(QUIZ);
      expect(args.resultsQuizId()).toBe(QUIZ);
      component.advanceToResults(); // a second click while navigating is ignored
      expect(w.finish).toHaveBeenCalledTimes(1);
    });

    it('quiz id fallbacks: the component id, then the service id; with no id at all finalization stays blocked', () => {
      const a = mount();
      answerCurrent(a);
      a.component.quizId.set('');
      a.component.advanceToResults();
      expect(a.w.finish.mock.calls[0][0].finalizeQuizId).toBe(QUIZ);
      expect(a.w.finish.mock.calls[0][0].resultsQuizId()).toBe(QUIZ);
      // With no quiz id anywhere the final-question rule cannot find a verdict, so finalization stays blocked.
      const b = mount();
      b.component.quizId.set('');
      b.w.serviceQuizId = '';
      b.component.advanceToResults();
      expect(b.w.finish).not.toHaveBeenCalled();
    });
  });

  describe('restoring the Show Results message after a return from Results', () => {
    const arm = () => {
      setUrl('/quiz/question/rxjs/3');
      const m = mount();
      writeResultsReachedMarker(QUIZ, () => ATTEMPT);
      return m;
    };

    it('on the last question, with this attempt\'s marker and no interaction, it repairs the stale index and forces the message', () => {
      const { w, component } = arm();
      component.currentQuestionIndex.set(0);
      flush();
      expect(component.currentQuestionIndex()).toBe(2);
      expect(w.setServiceIndex).toHaveBeenCalledWith(2);
      expect(w.forceMsg).toHaveBeenCalledWith(2, { isLastQuestion: true });
    });

    it('does nothing without a marker, before the last question, or with no questions', () => {
      const a = mount();
      setUrl('/quiz/question/rxjs/3');
      a.component.currentQuestionIndex.set(2);
      flush();
      expect(a.w.forceMsg).not.toHaveBeenCalled();
      const b = arm();
      setUrl('/quiz/question/rxjs/2');
      b.component.currentQuestionIndex.set(1);
      flush();
      expect(b.w.forceMsg).not.toHaveBeenCalled();
      const c = arm();
      c.component.totalQuestions.set(0);
      c.w.questions = [];
      flush();
      expect(c.w.forceMsg).not.toHaveBeenCalled();
    });

    it('stops asserting once the user interacted with that question, and when the message already is the Show Results one', () => {
      const a = arm();
      a.state._hasUserInteracted.add(2);
      flush();
      expect(a.w.forceMsg).not.toHaveBeenCalled();
      const b = arm();
      b.w.message.set(SHOW_RESULTS_MSG);
      flush();
      expect(b.w.forceMsg).not.toHaveBeenCalled();
    });

    it('re-asserts when something later overwrites the message (the effect reads it reactively)', () => {
      const { w, component } = arm();
      component.currentQuestionIndex.set(2);
      flush();
      expect(w.forceMsg).toHaveBeenCalledTimes(1);
      w.message.set('some baseline');
      flush();
      expect(w.forceMsg).toHaveBeenCalledTimes(2);
    });
  });
});
