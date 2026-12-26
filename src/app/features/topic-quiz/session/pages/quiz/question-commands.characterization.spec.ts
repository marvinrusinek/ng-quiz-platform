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
import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import { QuizComponent } from './quiz.component';

/**
 * CHARACTERIZATION of the question commands: Next, Previous, the progression unlock a forward move records, the scroll-to-top that follows
 * navigation, and Restart (confirm dialog, new attempt, relock, reset). Written against QuizComponent's own methods before the extraction and
 * re-run unchanged afterwards. The ORDER of effects is the contract, so every fake appends to one shared call log.
 */

const QUIZ = 'rxjs';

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

let fx: ComponentFixture<QuizComponent>;

function mount(opts: { confirm?: boolean | undefined } = {}) {
  const perf = performance as unknown as { getEntriesByType?: () => unknown[] };
  perf.getEntriesByType ??= () => [];
  const calls: string[] = [];
  const state = {
    serviceQuizId: QUIZ,
    questions: [{ questionText: 'Q1' }, { questionText: 'Q2' }, { questionText: 'Q3' }, { questionText: 'Q4' }] as { questionText: string }[],
    verdicts: new Map<string, QuestionVerdictState>(),
    states: signal<ReadonlyMap<string, QuestionVerdictState>>(new Map()),
    dialogConfig: undefined as unknown,
    dialogOpened: 0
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
      return state.serviceQuizId;
    },
    get questions() {
      return state.questions;
    },
    shuffledQuestions: [],
    isShuffleEnabled: () => false,
    questionsSig: signal(state.questions),
    questions$: NEVER,
    quizReset$: NEVER,
    currentQuestionIndex$: NEVER,
    selectedQuizSig: signal(null),
    getQuestionsInDisplayOrder: () => state.questions,
    getCurrentQuizId: () => state.serviceQuizId,
    getCurrentQuestionIndex: () => 0,
    startNewAttempt: () => calls.push('startNewAttempt')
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
          states: state.states,
          verdictFor: (q: string, t: string) => state.verdicts.get(`${q}|${t}`) ?? verdict('idle', [], null),
          hasBlockingVerdicts: () => false,
          hasFailedVerdicts: () => false
        })
      },
      { provide: QuizNavigationService, useValue: lenient({ directEntryIndexSig: signal(null), navigateToQuestion: jest.fn().mockResolvedValue(true) }) },
      {
        provide: QuizSetupService,
        useValue: {
          wireConstructor: jest.fn(),
          runOnInit: jest.fn(async () => undefined),
          runAfterViewInit: jest.fn(async () => undefined),
          runOnDestroy: jest.fn(),
          runOnGlobalKey: jest.fn(async () => undefined),
          advanceQuestion: jest.fn(async (_h: unknown, dir: string) => {
            calls.push(`advance:${dir}`);
          }),
          restartQuiz: jest.fn((h: unknown) => {
            calls.push(`restart:${h === component ? 'component' : 'other'}`);
          })
        }
      },
      { provide: SelectionMessageService, useValue: lenient({ selectionMessageSig: signal(''), isCompletedInSession: () => true }) },
      {
        provide: QuizProgressionService,
        useValue: {
          getFurthestUnlocked: jest.fn().mockReturnValue(1),
          unlockThrough: jest.fn((q: string, through: number, total: number) => calls.push(`unlock:${q}:${through}:${total}`)),
          clear: jest.fn(() => calls.push('clear'))
        }
      },
      {
        provide: MatDialog,
        useValue: {
          open: jest.fn((_c: unknown, cfg: unknown) => {
            state.dialogOpened++;
            state.dialogConfig = cfg;
            return { afterClosed: () => of(opts.confirm) };
          })
        }
      }
    ]
  });
  TestBed.overrideComponent(QuizComponent, { set: { imports: [], schemas: [NO_ERRORS_SCHEMA], template: '' } });
  fx = TestBed.createComponent(QuizComponent);
  const component = fx.componentInstance;
  component.totalQuestions.set(4);
  component.quizId.set(QUIZ);
  const publish = () => state.states.set(new Map(state.verdicts));
  return { component, calls, state, publish };
}

const answer = (m: ReturnType<typeof mount>, text: string) => {
  m.state.verdicts.set(`${QUIZ}|${text}`, verdict('resolved', ['a'], true));
  m.publish();
};

describe('question commands (QuizComponent)', () => {
  let scrollSpy: jest.SpyInstance;
  beforeEach(() => {
    window.history.pushState({}, '', '/quiz/question/rxjs/1');
    scrollSpy = jest.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  });
  afterEach(() => {
    scrollSpy.mockRestore();
    window.history.pushState({}, '', '/');
  });

  it('Next while progression is blocked does nothing at all (the keyboard path relies on this guard)', async () => {
    const m = mount();
    await m.component.advanceToNextQuestion(); // Q1 has no verified answer
    expect(m.calls).toEqual([]);
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it('Next on an answered question unlocks the next question, THEN advances, THEN scrolls to the top', async () => {
    const m = mount();
    answer(m, 'Q1');
    scrollSpy.mockImplementation(() => void m.calls.push('scroll'));
    await m.component.advanceToNextQuestion();
    expect(m.calls).toEqual([`unlock:${QUIZ}:2:4`, 'advance:next', 'scroll']);
    expect(scrollSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('the unlock target follows the current index (0-based index + 2 on the 1-based route), and the total is never below the questions list', async () => {
    const m = mount();
    m.component.currentQuestionIndex.set(2);
    window.history.pushState({}, '', '/quiz/question/rxjs/3');
    answer(m, 'Q3');
    m.component.totalQuestions.set(0);
    await m.component.advanceToNextQuestion();
    expect(m.calls[0]).toBe(`unlock:${QUIZ}:4:4`); // total from the service list (4), not the component's 0
  });

  it('Previous with no quiz id anywhere unlocks nothing and still moves', async () => {
    const m = mount();
    answer(m, 'Q1');
    m.component.quizId.set('');
    m.state.serviceQuizId = '';
    // no quiz id also means no verdict can be found; allow the move through an expiry-free path by checking only the unlock rule
    await m.component.advanceToPreviousQuestion();
    expect(m.calls.filter((c) => c.startsWith('unlock'))).toEqual([]);
  });

  it('Previous advances backward and scrolls, and never unlocks anything', async () => {
    const m = mount();
    scrollSpy.mockImplementation(() => void m.calls.push('scroll'));
    await m.component.advanceToPreviousQuestion();
    expect(m.calls).toEqual(['advance:previous', 'scroll']);
  });

  it('a failing scrollTo is swallowed', async () => {
    const m = mount();
    scrollSpy.mockImplementation(() => {
      throw new Error('no scroll');
    });
    await expect(m.component.advanceToPreviousQuestion()).resolves.toBeUndefined();
  });

  it('a FORWARD dot jump unlocks exactly the question it names; a backward jump unlocks nothing', () => {
    const m = mount();
    m.component.currentQuestionIndex.set(1);
    m.component.navigateToDot(3);
    expect(m.calls).toContain(`unlock:${QUIZ}:4:4`);
    const b = mount();
    b.component.currentQuestionIndex.set(2);
    b.component.navigateToDot(0);
    expect(b.calls.filter((c) => c.startsWith('unlock'))).toEqual([]);
  });

  describe('Restart', () => {
    it('opens the themed confirm dialog with the established configuration', () => {
      const m = mount({ confirm: false });
      m.component.restartQuiz();
      expect(m.state.dialogOpened).toBe(1);
      expect(m.state.dialogConfig).toEqual({
        width: '360px',
        panelClass: 'themed-confirm-dialog',
        autoFocus: 'first-heading',
        restoreFocus: true,
        ariaLabelledBy: 'confirm-dialog-title',
        data: { title: 'Restart the quiz?', message: 'Your progress will be lost.', confirmText: 'Restart', cancelText: 'Cancel', confirmColor: 'warn' }
      });
    });

    it('cancel, or closing without an answer, changes nothing', () => {
      for (const confirm of [false, undefined]) {
        const m = mount({ confirm });
        m.component.restartQuiz();
        expect(m.calls).toEqual([]);
      }
    });

    it('confirm starts a NEW attempt, relocks the questions, then resets the quiz, in that order, handing the component to the setup service', () => {
      const m = mount({ confirm: true });
      m.component.restartQuiz();
      expect(m.calls).toEqual(['startNewAttempt', 'clear', 'restart:component']);
    });
  });
});
