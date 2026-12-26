import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { NEVER, of } from 'rxjs';

import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizProgressionService } from '@features/topic-quiz/session/flow/quiz-progression.service';
import { QuizSetupService } from '@features/topic-quiz/session/flow/quiz-setup.service';
import { AnswerAnnouncementCoordinatorService } from '@features/topic-quiz/session/services/shared-option/answer-announcement-coordinator.service';
import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { TimerService } from '@features/topic-quiz/session/services/timer/timer.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import type {
  QuestionVerdictPhase,
  QuestionVerdictState
} from '@features/topic-quiz/session/services/verdict/question-verdict.types';
import {
  CURRENT_CHECK_FAILED_MESSAGE,
  EARLIER_CHECK_FAILED_MESSAGE
} from '@features/topic-quiz/session/services/verdict/verdict-notice';
import { NextButtonStateService } from '@features/topic-quiz/session/state/next-button-state.service';
import { createProgressionView, type ProgressionView } from './progression-view';
import { QuizComponent } from './quiz.component';

/**
 * CHARACTERIZATION of the progression view model: what the Next / Show Results gate, the verdict notice and the timeout announcement are
 * derived from, and, above all, WHEN they recompute.
 *
 * Every scenario goes through a small `Surface`, so the same scenarios run against every implementation of the view model. They were first
 * written against QuizComponent's own computeds (all passing before the extraction); the component adapter now drives the aliases of the
 * extracted factory and a second adapter drives `createProgressionView` directly. Nothing in a scenario changed between the two.
 * Verdict state, timer and button state are driven through real signals (the verdict service is a fake that exposes `states` and
 * `verdictFor`, exactly the two members the view model reads reactively); the quiz service's quiz id and question list are PLAIN
 * properties, as in the app, because the view model reads them non-reactively on purpose.
 */

const QUIZ = 'rxjs';
const Q0 = 'Which operator maps values?';
const Q1 = 'Select every operator that maps values';

function verdict(
  phase: QuestionVerdictPhase,
  selected: string[] = [],
  isResolvedCorrect: boolean | null = null
): QuestionVerdictState {
  return {
    phase,
    selectedOptionTexts: selected,
    selectedVerdicts: new Map(),
    remainingCorrectCount: null,
    correctOptionTexts: [],
    explanation: null,
    isResolvedCorrect
  } as unknown as QuestionVerdictState;
}

interface World {
  /** What the component's quiz service reports (plain properties, read non-reactively). */
  quizService: {
    quizId: string;
    questions: { questionText: string }[];
    currentIndex: number;
  };
  verdictMap: Map<string, QuestionVerdictState>;
  verdictStates: ReturnType<typeof signal<ReadonlyMap<string, QuestionVerdictState>>>;
  flags: { blocking: boolean; failed: boolean };
  seenQuizIds: (string | undefined)[];
  timer: TimerService;
  nextButton: NextButtonStateService;
  announcer: AnswerAnnouncementCoordinatorService;
}

/** The surface every implementation exposes, plus the drivers a scenario uses. */
interface Surface {
  verdictState(): QuestionVerdictState | null;
  blocksProgression(): boolean;
  finalQuestionCanSubmit(): boolean;
  timerExpired(): boolean;
  liveTimerExpiry(): boolean;
  timeoutExplanationSpoken(): string;
  verdictNotice(): { message: string; canRetry: boolean } | null;
  nextEnabled(): boolean;
  resultsBlockedByVerdicts(): boolean;
  setIndex(index: number): void;
  setComponentQuizId(id: string): void;
  world: World;
  /** Publish the verdict map the way the real service does: a NEW map object on its `states` signal. */
  publish(): void;
}

function makeWorld(): World {
  const verdictMap = new Map<string, QuestionVerdictState>();
  return {
    quizService: {
      quizId: QUIZ,
      questions: [{ questionText: Q0 }, { questionText: Q1 }],
      currentIndex: 0
    },
    verdictMap,
    verdictStates: signal<ReadonlyMap<string, QuestionVerdictState>>(new Map(verdictMap)),
    flags: { blocking: false, failed: false },
    seenQuizIds: [],
    timer: undefined as unknown as TimerService,
    nextButton: undefined as unknown as NextButtonStateService,
    announcer: undefined as unknown as AnswerAnnouncementCoordinatorService
  };
}

/** Adapter 1: the view model as QuizComponent implements it today. */
function mountComponent(): Surface {
  const perf = performance as unknown as { getEntriesByType?: () => unknown[] };
  perf.getEntriesByType ??= () => [];
  const world = makeWorld();
  const fakeVerdicts = {
    states: world.verdictStates,
    verdictFor: (quizId: string, text: string) => world.verdictMap.get(`${quizId}|${text}`) ?? verdict('idle'),
    hasBlockingVerdicts: (quizId?: string) => {
      world.seenQuizIds.push(quizId);
      return world.flags.blocking;
    },
    hasFailedVerdicts: (quizId?: string) => {
      world.seenQuizIds.push(quizId);
      return world.flags.failed;
    }
  };
  let component!: QuizComponent;
  const quizService = {
    get quizId() {
      return world.quizService.quizId;
    },
    get questions() {
      return world.quizService.questions;
    },
    shuffledQuestions: [],
    questions$: NEVER,
    quizReset$: NEVER,
    currentQuestionIndex$: NEVER,
    questionsSig: signal([]),
    selectedQuizSig: signal(null),
    isShuffleEnabled: () => false,
    getQuestionsInDisplayOrder: () => world.quizService.questions,
    getCurrentQuizId: () => world.quizService.quizId,
    getCurrentQuestionIndex: () => world.quizService.currentIndex
  };
  const lenient = <T extends object>(known: T): T =>
    new Proxy(known, {
      get: (target, prop) => {
        if (prop in target) return (target as Record<PropertyKey, unknown>)[prop];
        if (prop === 'then') return undefined;
        return jest.fn();
      }
    });

  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideNoopAnimations(),
      provideRouter([]),
      { provide: QuizService, useValue: lenient(quizService) },
      { provide: QuestionVerdictService, useValue: lenient(fakeVerdicts) },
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
        useValue: lenient({ selectionMessageSig: signal(''), isCompletedInSession: () => true })
      },
      {
        provide: QuizProgressionService,
        useValue: { getFurthestUnlocked: jest.fn().mockReturnValue(1), unlockThrough: jest.fn(), clear: jest.fn() }
      },
      { provide: MatDialog, useValue: { open: jest.fn(() => ({ afterClosed: () => of(true) })) } }
    ]
  });
  TestBed.overrideComponent(QuizComponent, { set: { imports: [], schemas: [NO_ERRORS_SCHEMA], template: '' } });
  const fixture = TestBed.createComponent(QuizComponent);
  component = fixture.componentInstance;
  world.timer = TestBed.inject(TimerService);
  world.nextButton = TestBed.inject(NextButtonStateService);
  world.announcer = TestBed.inject(AnswerAnnouncementCoordinatorService);
  const internals = component as unknown as {
    currentVerdictState: () => QuestionVerdictState | null;
    currentQuestionTimerExpired: () => boolean;
    progression: ProgressionView;
  };

  return {
    world,
    verdictState: () => internals.currentVerdictState(),
    blocksProgression: () => component.currentVerdictBlocksProgression(),
    finalQuestionCanSubmit: () => component.finalQuestionCanSubmit(),
    timerExpired: () => internals.currentQuestionTimerExpired(),
    liveTimerExpiry: () => component.isLiveTimerExpiryForCurrentQuestion(),
    timeoutExplanationSpoken: () => component.timeoutExplanationSpoken(),
    verdictNotice: () => component.verdictNotice(),
    nextEnabled: () => component.nextButtonEnabled(),
    // The component's own progression view, the exact call the removed private hasBlockingVerdicts() delegated to (not the broader Results eligibility).
    resultsBlockedByVerdicts: () => internals.progression.resultsBlockedByVerdicts(),
    setIndex: (index: number) => {
      world.quizService.currentIndex = index;
      component.currentQuestionIndex.set(index);
    },
    setComponentQuizId: (id: string) => component.quizId.set(id),
    publish: () => world.verdictStates.set(new Map(world.verdictMap))
  };
}

/** Adapter 2: the extracted factory, wired to the same kinds of fakes (real signals for everything reactive). */
function mountFactory(): Surface {
  const world = makeWorld();
  const timer = { expiredForQuestionIndexSig: signal(-1), expiredOnArrivalSig: signal(-1) };
  const nextButton = { isButtonEnabled: signal(false) };
  const announcer = { timeoutExplanation: signal<{ index: number; text: string } | null>(null) };
  world.timer = timer as unknown as TimerService;
  world.nextButton = nextButton as unknown as NextButtonStateService;
  world.announcer = announcer as unknown as AnswerAnnouncementCoordinatorService;
  const quizService = {
    get quizId() {
      return world.quizService.quizId;
    },
    get questions() {
      return world.quizService.questions;
    },
    shuffledQuestions: [],
    isShuffleEnabled: () => false,
    getQuestionsInDisplayOrder: () => world.quizService.questions,
    getCurrentQuestionIndex: () => world.quizService.currentIndex
  };
  const verdicts = {
    states: world.verdictStates,
    verdictFor: (quizId: string, text: string) => world.verdictMap.get(`${quizId}|${text}`) ?? verdict('idle'),
    hasBlockingVerdicts: (quizId?: string) => {
      world.seenQuizIds.push(quizId);
      return world.flags.blocking;
    },
    hasFailedVerdicts: (quizId?: string) => {
      world.seenQuizIds.push(quizId);
      return world.flags.failed;
    }
  };
  const currentQuestionIndex = signal(0);
  const quizId = signal('');
  const view = createProgressionView({
    quizService: quizService as never,
    verdicts: verdicts as never,
    timer,
    nextButtonEnabled: () => nextButton.isButtonEnabled(),
    timeoutExplanation: () => announcer.timeoutExplanation(),
    currentQuestionIndex,
    quizId
  });
  return {
    world,
    verdictState: view.verdictState,
    blocksProgression: view.blocksProgression,
    finalQuestionCanSubmit: view.finalQuestionCanSubmit,
    timerExpired: view.timerExpired,
    liveTimerExpiry: view.liveTimerExpiry,
    timeoutExplanationSpoken: view.timeoutExplanationSpoken,
    verdictNotice: view.verdictNotice,
    nextEnabled: view.nextEnabled,
    resultsBlockedByVerdicts: view.resultsBlockedByVerdicts,
    setIndex: (index: number) => {
      world.quizService.currentIndex = index;
      currentQuestionIndex.set(index);
    },
    setComponentQuizId: (id: string) => quizId.set(id),
    publish: () => world.verdictStates.set(new Map(world.verdictMap))
  };
}

const adapters: [string, () => Surface][] = [
  ['QuizComponent computeds (aliases of the factory)', mountComponent],
  ['createProgressionView directly', mountFactory]
];

describe.each(adapters)('progression view model characterization (%s)', (_name, mount) => {
  let s: Surface;
  beforeEach(() => {
    s = mount();
  });
  afterEach(() => TestBed.resetTestingModule());

  const put = (text: string, state: QuestionVerdictState) => {
    s.world.verdictMap.set(`${QUIZ}|${text}`, state);
    s.publish();
  };

  describe('the verdict state of the CURRENT question', () => {
    it('is the verdict for the question at the current index, and follows the index', () => {
      put(Q0, verdict('resolved', ['map'], true));
      put(Q1, verdict('incomplete', ['map']));
      expect(s.verdictState()?.phase).toBe('resolved');

      s.setIndex(1);
      expect(s.verdictState()?.phase).toBe('incomplete');
    });

    it('is null while the quiz id or the question text is not available yet', () => {
      s.world.quizService.quizId = '';
      expect(s.verdictState()).toBeNull();
    });

    it('REGRESSION (dependency tracking): a first evaluation that found no quiz id must still recompute when a verdict arrives later', () => {
      // The quiz id and question list are read non-reactively inside the helper. If the FIRST evaluation returned early before reading
      // the verdict service's signal, this computed would never be invalidated again and Next would stay stuck forever.
      s.world.quizService.quizId = '';
      expect(s.verdictState()).toBeNull();
      expect(s.nextEnabled()).toBe(false);

      s.world.quizService.quizId = QUIZ; // settles (plain property, no signal change)
      put(Q0, verdict('resolved', ['map'], true)); // the verdict service publishes

      expect(s.verdictState()?.phase).toBe('resolved');
      s.world.nextButton.isButtonEnabled.set(true);
      expect(s.nextEnabled()).toBe(true);
    });
  });

  describe('blocksProgression (Next) and finalQuestionCanSubmit (Show Results)', () => {
    it.each<[string, QuestionVerdictState | null, boolean]>([
      ['no state at all', null, true],
      ['idle, nothing selected', verdict('idle'), true],
      ['idle with a selection (no check yet)', verdict('idle', ['map']), true],
      ['a check in flight', verdict('checking', ['map']), true],
      ['a failed check', verdict('error', ['map']), true],
      ['a partial multi-answer selection', verdict('incomplete', ['map']), false],
      ['a resolved WRONG answer', verdict('resolved', ['filter'], false), false],
      ['a resolved CORRECT answer', verdict('resolved', ['map'], true), false],
      ['an expired question', verdict('expired'), false]
    ])('%s: blocks Next = %s', (_n, state, expected) => {
      if (state) put(Q0, state);
      expect(s.blocksProgression()).toBe(expected);
    });

    it('applies the same rule to Show Results (it just cannot be bypassed by a local timer expiry)', () => {
      put(Q0, verdict('checking', ['map']));
      expect(s.finalQuestionCanSubmit()).toBe(false);
      put(Q0, verdict('resolved', ['map'], true));
      expect(s.finalQuestionCanSubmit()).toBe(true);
    });

    it('a LOCAL timer expiry on the current question unblocks Next, but not Show Results', () => {
      put(Q0, verdict('checking', ['map']));
      expect(s.blocksProgression()).toBe(true);

      s.world.timer.expiredForQuestionIndexSig.set(0);

      expect(s.blocksProgression()).toBe(false);
      expect(s.finalQuestionCanSubmit()).toBe(false);
    });

    it('recomputes when the verdict publishes, with no other change', () => {
      put(Q0, verdict('checking', ['map']));
      expect(s.blocksProgression()).toBe(true);
      put(Q0, verdict('resolved', ['map'], true));
      expect(s.blocksProgression()).toBe(false);
    });
  });

  describe('timer expiry for the current question', () => {
    it('timerExpired compares the timer signal with the quiz service index (a non-reactive read)', () => {
      s.world.timer.expiredForQuestionIndexSig.set(0);
      s.world.quizService.currentIndex = 0;
      expect(s.timerExpired()).toBe(true);
      s.world.quizService.currentIndex = 1;
      expect(s.timerExpired()).toBe(false);
    });

    it('is a LIVE expiry only when it expired for this question and NOT on arrival', () => {
      s.world.timer.expiredForQuestionIndexSig.set(0);
      s.world.timer.expiredOnArrivalSig.set(-1);
      expect(s.liveTimerExpiry()).toBe(true);

      s.world.timer.expiredOnArrivalSig.set(0); // restored after a refresh or a revisit
      expect(s.liveTimerExpiry()).toBe(false);

      s.world.timer.expiredOnArrivalSig.set(-1);
      s.setIndex(1); // expired for question 0, we are on question 1
      expect(s.liveTimerExpiry()).toBe(false);
    });

    it('speaks the timeout explanation only for this question AND only for a live expiry', () => {
      s.world.announcer.timeoutExplanation.set({ index: 0, text: 'Time is up: the answer is map.' });
      expect(s.timeoutExplanationSpoken()).toBe(''); // no expiry yet

      s.world.timer.expiredForQuestionIndexSig.set(0);
      expect(s.timeoutExplanationSpoken()).toBe('Time is up: the answer is map.');

      s.world.announcer.timeoutExplanation.set({ index: 1, text: 'another question' });
      expect(s.timeoutExplanationSpoken()).toBe('');

      s.world.announcer.timeoutExplanation.set({ index: 0, text: 'again' });
      s.world.timer.expiredOnArrivalSig.set(0);
      expect(s.timeoutExplanationSpoken()).toBe(''); // restored, not live
    });
  });

  describe('the verdict notice', () => {
    it('offers Retry for a failed CURRENT check', () => {
      put(Q0, verdict('error', ['map']));
      expect(s.verdictNotice()).toEqual({ message: CURRENT_CHECK_FAILED_MESSAGE, canRetry: true });
    });

    it('names an EARLIER failed check without Retry, and shows nothing when no check failed', () => {
      expect(s.verdictNotice()).toBeNull();
      s.world.flags.failed = true;
      s.publish(); // the verdict service's own state changed
      expect(s.verdictNotice()).toEqual({ message: EARLIER_CHECK_FAILED_MESSAGE, canRetry: false });
    });

    it('asks the verdict service about the component quiz id, falling back to the quiz service one', () => {
      s.world.flags.failed = true;
      s.publish();
      s.verdictNotice();
      expect(s.world.seenQuizIds.pop()).toBe(QUIZ); // the component's own id is empty: the quiz service's id is used

      s.setComponentQuizId('from-component');
      s.verdictNotice();
      expect(s.world.seenQuizIds.pop()).toBe('from-component');
    });
  });

  describe('Next enabled', () => {
    it('needs the button state AND no verdict blocking; an expired verdict opens it even if the button state is off', () => {
      put(Q0, verdict('resolved', ['map'], true));
      expect(s.nextEnabled()).toBe(false); // verdict allows it, the button state does not yet

      s.world.nextButton.isButtonEnabled.set(true);
      expect(s.nextEnabled()).toBe(true);

      put(Q0, verdict('checking', ['map']));
      expect(s.nextEnabled()).toBe(false); // blocked again, whatever the button says

      put(Q0, verdict('expired'));
      s.world.nextButton.isButtonEnabled.set(false);
      expect(s.nextEnabled()).toBe(true); // expired: open regardless
    });

    it('recomputes from each of its three sources independently', () => {
      put(Q0, verdict('incomplete', ['map']));
      expect(s.nextEnabled()).toBe(false);

      s.world.nextButton.isButtonEnabled.set(true); // source 1
      expect(s.nextEnabled()).toBe(true);

      put(Q0, verdict('error', ['map'])); // source 2: the verdict
      expect(s.nextEnabled()).toBe(false);

      put(Q0, verdict('resolved', ['map'], false));
      expect(s.nextEnabled()).toBe(true);
      s.world.timer.expiredForQuestionIndexSig.set(0); // source 3 (via blocking): a local expiry never re-blocks
      expect(s.nextEnabled()).toBe(true);
    });
  });

  describe('Results blocked by verdicts (the eligibility half; visibility is separate)', () => {
    it('is blocked by any quiz-wide blocking verdict, else by the final question not being submittable', () => {
      put(Q0, verdict('resolved', ['map'], true));
      expect(s.resultsBlockedByVerdicts()).toBe(false);

      s.world.flags.blocking = true;
      expect(s.resultsBlockedByVerdicts()).toBe(true);

      s.world.flags.blocking = false;
      put(Q0, verdict('checking', ['map']));
      expect(s.resultsBlockedByVerdicts()).toBe(true);
    });

    it('asks the verdict service with the component quiz id, falling back to the quiz service id', () => {
      s.resultsBlockedByVerdicts();
      expect(s.world.seenQuizIds.pop()).toBe(QUIZ);
      s.setComponentQuizId('from-component');
      s.resultsBlockedByVerdicts();
      expect(s.world.seenQuizIds.pop()).toBe('from-component');
    });
  });
});
