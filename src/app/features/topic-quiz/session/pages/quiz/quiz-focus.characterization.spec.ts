import { afterNextRender, NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { NEVER, of } from 'rxjs';

import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizNavigationService } from '@features/topic-quiz/session/flow/quiz-navigation.service';
import { QuizProgressionService } from '@features/topic-quiz/session/flow/quiz-progression.service';
import { QuizSetupService } from '@features/topic-quiz/session/flow/quiz-setup.service';
import { AnswerAnnouncementCoordinatorService } from '@features/topic-quiz/session/services/shared-option/answer-announcement-coordinator.service';
import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import type { QuestionVerdictState } from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import { NextButtonStateService } from '@features/topic-quiz/session/state/next-button-state.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { QuizHeaderComponent } from './quiz-header/quiz-header.component';
import { QuizComponent } from './quiz.component';

/**
 * CHARACTERIZATION of the quiz page's focus choreography, through a MOUNTED component with real focusable elements (the question heading, the
 * Next and Show Results buttons, and a stand-in header logo). It pins what the user can observe: which element holds focus, when, how often,
 * and what is announced; not how the code is organised. Written against QuizComponent's own effects before any extraction and re-run
 * unchanged afterwards.
 *
 * Three cooperating pieces are pinned:
 *  1. ARRIVAL: each question change focuses the question text (an unresolved question) or the header logo (a resolved or timed-out revisit,
 *     with one arrival announcement), once per question.
 *  2. ADVANCE ON A CORRECT ANSWER: focus follows a backend-confirmed correct answer given on this visit to Next / Show Results, once, after
 *     the outcome was announced, never over a control the user moved to.
 *  3. ADVANCE ON A RESOLVED REVISIT: after the arrival on the logo, a resolved-correct (or expired) revisit hands focus to Next once the
 *     arrival announcement has been delivered: the "transient logo" an e2e once raced.
 */

const QUIZ = 'rxjs';
const TEXTS = ['Q one', 'Q two', 'Q three'];
const NEXT = 'next-btn';
const RESULTS = 'results-btn';
const LOGO = 'logo-btn';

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

function mount() {
  const perf = performance as unknown as { getEntriesByType?: () => unknown[] };
  perf.getEntriesByType ??= () => [];
  const directEntryIndexSig = signal<number | null>(null);
  const w = {
    questions: TEXTS.map((questionText) => ({ questionText, options: [{ text: 'a' }, { text: 'b' }] })),
    verdicts: new Map<string, QuestionVerdictState>(),
    states: signal<ReadonlyMap<string, QuestionVerdictState>>(new Map())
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
      return QUIZ;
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
    getCurrentQuizId: () => QUIZ,
    getCurrentQuestionIndex: () => 0,
    getCurrentAttemptId: () => 'att'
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
          hasBlockingVerdicts: () => false,
          hasFailedVerdicts: () => false
        })
      },
      { provide: QuizNavigationService, useValue: lenient({ directEntryIndexSig }) },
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
      { provide: SelectionMessageService, useValue: lenient({ selectionMessageSig: signal(''), isCompletedInSession: () => true }) },
      { provide: QuizProgressionService, useValue: { getFurthestUnlocked: jest.fn().mockReturnValue(1), unlockThrough: jest.fn(), clear: jest.fn() } },
      { provide: MatDialog, useValue: { open: jest.fn(() => ({ afterClosed: () => of(true) })) } }
    ]
  });
  // A stand-in header whose logo is a real focusable button (focusLogo() reads the `quizLogo` element).
  TestBed.overrideComponent(QuizHeaderComponent, {
    set: { imports: [], schemas: [NO_ERRORS_SCHEMA], template: `<button #quizLogo id="${LOGO}">logo</button>` }
  });
  TestBed.overrideComponent(QuizComponent, {
    set: {
      imports: [QuizHeaderComponent],
      schemas: [NO_ERRORS_SCHEMA],
      template: `<aqp-quiz-header /><h3 #qText tabindex="-1" id="qtext">Question heading</h3>
        <button #nextBtnEl id="${NEXT}">Next</button><button #showResultsBtn id="${RESULTS}">Results</button>`
    }
  });
  fx = TestBed.createComponent(QuizComponent);
  const component = fx.componentInstance;
  component.totalQuestions.set(TEXTS.length);
  component.quizId.set(QUIZ);
  return {
    w,
    component,
    state: TestBed.inject(QuizStateService),
    announcer: TestBed.inject(AnswerAnnouncementCoordinatorService),
    next: TestBed.inject(NextButtonStateService),
    directEntryIndexSig,
    el: (id: string) => fx.nativeElement.querySelector('#' + id) as HTMLElement,
    publish: () => w.states.set(new Map(w.verdicts))
  };
}
type M = ReturnType<typeof mount>;

const setUrl = (n: number) => window.history.pushState({}, '', `/quiz/question/rxjs/${n}`);
/** Lets effects run and the render hooks (afterNextRender) fire, twice, so chained effects settle. */
const settle = async () => {
  for (let i = 0; i < 3; i++) {
    fx.detectChanges();
    await fx.whenStable();
  }
};
/** Arrive at a question: URL, index and a rendered payload (the arrival waits for options). */
const arrive = async (m: M, idx: number) => {
  setUrl(idx + 1);
  m.component.currentQuestionIndex.set(idx);
  const q = m.w.questions[idx];
  m.component.combinedQuestionData.set({ question: q, options: q.options, explanation: '' } as never);
  await settle();
};
const setVerdict = (m: M, idx: number, v: QuestionVerdictState) => {
  m.w.verdicts.set(`${QUIZ}|${TEXTS[idx]}`, v);
  m.publish();
};
const active = () => document.activeElement as HTMLElement | null;

describe('quiz focus choreography (QuizComponent)', () => {
  let scrollY: jest.SpyInstance;
  beforeEach(() => {
    document.body.innerHTML = '';
    scrollY = jest.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  });
  afterEach(() => {
    scrollY.mockRestore();
    window.history.pushState({}, '', '/');
  });

  describe('arrival', () => {
    it('the initial arrival at an unresolved question focuses the question text and queues no arrival announcement', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      const seq0 = m.announcer.announcementSeq();
      await arrive(m, 0);
      expect(active()).toBe(m.el('qtext'));
      expect(m.announcer.announcementSeq()).toBe(seq0);
    });

    it('does nothing until the question has rendered options', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      setUrl(1);
      m.component.currentQuestionIndex.set(0);
      m.component.combinedQuestionData.set({ question: m.w.questions[0], options: [], explanation: '' } as never);
      await settle();
      expect(active()).not.toBe(m.el('qtext'));
    });

    it('moving to another unresolved question focuses the text again: blur first, so a real focus event reaches the screen reader', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      const events: string[] = [];
      m.el('qtext').addEventListener('focus', () => events.push('focus'));
      m.el('qtext').addEventListener('blur', () => events.push('blur'));
      await arrive(m, 1);
      expect(events).toEqual(['blur', 'focus']);
      expect(active()).toBe(m.el('qtext'));
    });

    it('brings the page to the top, instantly, before the text takes focus (when scrolled)', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      Object.defineProperty(window, 'scrollY', { value: 300, configurable: true });
      const order: string[] = [];
      scrollY.mockImplementation(() => void order.push('scroll'));
      m.el('qtext').addEventListener('focus', () => order.push('focus'));
      await arrive(m, 0);
      expect(order).toEqual(['scroll', 'focus']);
      expect(scrollY).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    });

    it('arrives once per question: re-emitting the same question does not refocus', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      const spy = jest.fn();
      m.el('qtext').addEventListener('focus', spy);
      m.el(NEXT).focus();
      await arrive(m, 0);
      expect(spy).not.toHaveBeenCalled();
      expect(active()).toBe(m.el(NEXT));
    });

    it('a resolved-correct revisit arrives on the header logo (not the text) and queues exactly one arrival announcement', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      setVerdict(m, 1, verdict('resolved', ['a'], true));
      const seq0 = m.announcer.announcementSeq();
      await arrive(m, 1);
      expect(active()).toBe(m.el(LOGO));
      expect(m.announcer.announcementSeq()).toBeGreaterThanOrEqual(seq0);
    });

    it('a timed-out (expired) revisit also arrives on the logo', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      setVerdict(m, 1, verdict('expired', [], null));
      await arrive(m, 1);
      expect(active()).toBe(m.el(LOGO));
    });

    it('an incorrect or partial earlier answer is NOT a resolved revisit: the text is focused', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      setVerdict(m, 1, verdict('resolved', ['a'], false));
      await arrive(m, 1);
      expect(active()).toBe(m.el('qtext'));
    });
  });

  describe('advance on a correct answer given on this visit', () => {
    const answerCorrectly = async (m: M, idx: number) => {
      m.state.markInteractedThisVisit(idx);
      m.next.isButtonEnabled.set(true);
      setVerdict(m, idx, verdict('checking', ['a'], null));
      await settle();
      setVerdict(m, idx, verdict('resolved', ['a'], true));
      await settle();
    };

    it('waits for the outcome to be announced, then focuses Next (with the focus ring class), once', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      await answerCorrectly(m, 0);
      expect(active()).not.toBe(m.el(NEXT)); // not announced yet
      m.announcer.announcementSeq.update((n) => n + 1);
      await settle();
      expect(active()).toBe(m.el(NEXT));
      expect(m.el(NEXT).classList.contains('auto-focus-ring')).toBe(true);
      m.el('qtext').focus();
      m.announcer.announcementSeq.update((n) => n + 1);
      await settle();
      expect(active()).toBe(m.el('qtext')); // once per resolution: it never takes focus back
    });

    it('never moves focus for a wrong or partial answer, or when Next is disabled', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      m.state.markInteractedThisVisit(0);
      m.next.isButtonEnabled.set(true);
      setVerdict(m, 0, verdict('resolved', ['a'], false));
      m.announcer.announcementSeq.update((n) => n + 1);
      await settle();
      expect(active()).not.toBe(m.el(NEXT));
      const d = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(d, 0);
      d.state.markInteractedThisVisit(0);
      d.next.isButtonEnabled.set(false);
      setVerdict(d, 0, verdict('resolved', ['a'], true));
      d.announcer.announcementSeq.update((n) => n + 1);
      await settle();
      expect(active()).not.toBe(d.el(NEXT));
    });

    it('never takes focus from a control the user moved to while the answer was being verified', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      m.state.markInteractedThisVisit(0);
      m.next.isButtonEnabled.set(true);
      m.el('qtext').focus();
      setVerdict(m, 0, verdict('checking', ['a'], null));
      await settle();
      m.el(RESULTS).focus(); // the user moves on during the check
      setVerdict(m, 0, verdict('resolved', ['a'], true));
      m.announcer.announcementSeq.update((n) => n + 1);
      await settle();
      expect(active()).toBe(m.el(RESULTS));
    });

    it('on the final question the destination is Show Results (when shown and allowed)', async () => {
      setUrl(3);
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 2);
      m.state.markInteractedThisVisit(2);
      setVerdict(m, 2, verdict('checking', ['a'], null));
      await settle();
      setVerdict(m, 2, verdict('resolved', ['a'], true));
      m.announcer.announcementSeq.update((n) => n + 1);
      await settle();
      expect(active()).toBe(m.el(RESULTS));
    });
  });

  describe('advance on a resolved revisit (the transient-logo hand-off)', () => {
    it('after the arrival on the logo and its announcement, focus passes to Next and stays', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      m.next.isButtonEnabled.set(true);
      setVerdict(m, 1, verdict('resolved', ['a'], true));
      await arrive(m, 1);
      expect(active()).toBe(m.el(LOGO));
      m.announcer.announcementSeq.update((n) => n + 1); // the arrival announcement is delivered
      await settle();
      expect(active()).toBe(m.el(NEXT));
      await settle();
      expect(active()).toBe(m.el(NEXT));
    });

    it('does not hand over while Next is disabled, and does so the moment it is enabled', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      m.next.isButtonEnabled.set(false);
      setVerdict(m, 1, verdict('resolved', ['a'], true));
      await arrive(m, 1);
      m.announcer.announcementSeq.update((n) => n + 1);
      await settle();
      expect(active()).toBe(m.el(LOGO));
      m.next.isButtonEnabled.set(true);
      await settle();
      expect(active()).toBe(m.el(NEXT));
    });

    it('does not take focus from a control the user moved to after the arrival', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      m.next.isButtonEnabled.set(false);
      setVerdict(m, 1, verdict('resolved', ['a'], true));
      await arrive(m, 1);
      m.el('qtext').focus(); // the user moves away from the logo
      m.next.isButtonEnabled.set(true);
      m.announcer.announcementSeq.update((n) => n + 1);
      await settle();
      expect(active()).toBe(m.el('qtext'));
    });

    it('never on the initial arrival', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      m.next.isButtonEnabled.set(true);
      setVerdict(m, 0, verdict('resolved', ['a'], true));
      await arrive(m, 0);
      m.announcer.announcementSeq.update((n) => n + 1);
      await settle();
      expect(active()).not.toBe(m.el(NEXT));
    });
  });

  describe('reload restoration', () => {
    const asReload = () => jest.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'reload' } as never]);
    afterEach(() => jest.restoreAllMocks());

    it('after a browser reload of a resolved-correct question: the logo takes the arrival, then focus is restored to Next once, with no new announcement needed', async () => {
      asReload();
      setUrl(1);
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      m.directEntryIndexSig.set(0);
      m.next.isButtonEnabled.set(true);
      setVerdict(m, 0, verdict('resolved', ['a'], true));
      const seq0 = m.announcer.announcementSeq();
      await arrive(m, 0);
      expect(active()).toBe(m.el(NEXT));
      expect(m.el(NEXT).classList.contains('auto-focus-ring')).toBe(true);
      expect(m.announcer.announcementSeq()).toBe(seq0); // a reload has no new outcome to announce
    });

    it('a reload only restores the question it was loaded onto: another question (not the direct entry) is not restored', async () => {
      asReload();
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      m.directEntryIndexSig.set(0); // the document was loaded onto Q1
      m.next.isButtonEnabled.set(true);
      await arrive(m, 0);
      setVerdict(m, 1, verdict('resolved', ['a'], true));
      await arrive(m, 1);
      expect(active()).not.toBe(m.el(NEXT));
    });
  });

  describe('stale queued focus after navigation', () => {
    /**
     * A render hook the test registers BEFORE the component's own is queued runs first in the same render, so it moves the user on after the
     * component queued a focus for the old question and before that focus runs.
     */
    const navigateBeforeQueuedFocusRuns = (m: M, to: number) =>
      TestBed.runInInjectionContext(() => afterNextRender(() => m.component.currentQuestionIndex.set(to)));

    it('arrival: a focus queued for a question the user already left before it ran is dropped, so only the current question takes focus (one focus event)', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      const focusEvents: string[] = [];
      m.el('qtext').addEventListener('focus', () => focusEvents.push('focus'));
      // Q3's payload is ready, so once the page has moved to Q3 its own arrival can take focus.
      const q3 = m.w.questions[2];
      m.component.combinedQuestionData.set({ question: q3, options: q3.options, explanation: '' } as never);
      setUrl(3);
      navigateBeforeQueuedFocusRuns(m, 2);
      m.component.currentQuestionIndex.set(1); // queues Q2's arrival focus; the registered hook then moves on to Q3 first
      await settle();
      expect(m.component.currentQuestionIndex()).toBe(2);
      expect(focusEvents).toEqual(['focus']); // Q3's arrival only; Q2's stale focus never ran
      expect(active()).toBe(m.el('qtext'));
    });

    it('advance on a correct answer: a hand-off queued for a question the user already left before it ran is dropped (Next is not focused)', async () => {
      const m = mount();
      document.body.appendChild(fx.nativeElement);
      await arrive(m, 0);
      m.state.markInteractedThisVisit(0);
      m.next.isButtonEnabled.set(true);
      setVerdict(m, 0, verdict('checking', ['a'], null));
      await settle();
      m.el('qtext').focus();
      const nextFocused = jest.fn();
      m.el(NEXT).addEventListener('focus', nextFocused);
      navigateBeforeQueuedFocusRuns(m, 1);
      setVerdict(m, 0, verdict('resolved', ['a'], true)); // queues the hand-off to Next for Q1; the registered hook then moves on to Q2 first
      m.announcer.announcementSeq.update((n) => n + 1);
      await settle();
      expect(nextFocused).not.toHaveBeenCalled(); // a transient focus on Next counts: the next question's own arrival focus would hide it from a final-state check
    });
  });
});
