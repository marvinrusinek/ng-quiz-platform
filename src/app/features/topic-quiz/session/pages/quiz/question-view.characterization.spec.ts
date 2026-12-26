import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { NEVER, of } from 'rxjs';

import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { QuizProgressionService } from '@features/topic-quiz/session/flow/quiz-progression.service';
import { QuizSetupService } from '@features/topic-quiz/session/flow/quiz-setup.service';
import { QuizQuestionManagerService } from '@features/topic-quiz/session/flow/quizquestionmgr.service';
import { TopicQuizTypeRegistry } from '@features/topic-quiz/session/services/api/topic-quiz-type-registry.service';
import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { createQuestionView } from './question-view';
import { QuizComponent } from './quiz.component';

/**
 * CHARACTERIZATION of the question view model: WHICH question (and options, explanation) the page renders, and the question TEXT with its
 * "Select N correct answers" banner. Written against QuizComponent's own computeds before the extraction and re-run, unchanged, against the
 * extracted factory through a second adapter.
 *
 * Order of rules, which the scenarios pin: (1) the questions signal is tracked first; (2) on a /question/{quiz}/{N} URL whose question
 * exists with options, a payload that does not match it (or is empty) is replaced by the URL's question; (3) with no payload question the
 * payload passes through; (4) while shuffle is active the shuffled question at the current index replaces the payload. The quiz service's
 * `questions` already returns the display (shuffled) order, so the URL rule works in display order.
 */

interface Q {
  questionText: string;
  options: { text: string }[];
  explanation?: string;
}
const mk = (t: string, n = 2, explanation?: string): Q => ({
  questionText: t,
  options: Array.from({ length: n }, (_, i) => ({ text: `${t} #${i}` })),
  explanation
});
const A = mk('Alpha question', 3, 'alpha-expl');
const B = mk('Bravo question', 2, 'bravo-expl');
const C = mk('Charlie question', 4);

interface World {
  canonical: Q[];
  shuffled: Q[];
  shuffleOn: boolean;
  questionsSig: ReturnType<typeof signal<Q[]>>;
  counts: Map<string, number | null>;
  bannerCalls: [number, number | undefined][];
}
interface Surface {
  view(): { question: Q; options: unknown[]; explanation: string } | null;
  text(): string;
  setPayload(q: Q | null): void;
  setIndex(i: number): void;
  setTextSig(t: string): void;
  world: World;
}

function makeWorld(): World {
  return {
    canonical: [A, B, C],
    shuffled: [],
    shuffleOn: false,
    questionsSig: signal<Q[]>([]),
    counts: new Map(),
    bannerCalls: []
  };
}
const setUrl = (path: string) => window.history.pushState({}, '', path);

function mountComponent(): Surface {
  const perf = performance as unknown as { getEntriesByType?: () => unknown[] };
  perf.getEntriesByType ??= () => [];
  const world = makeWorld();
  const quizService = {
    get quizId() {
      return 'rxjs';
    },
    get questions() {
      return world.shuffleOn && world.shuffled.length > 0 ? world.shuffled : world.canonical;
    },
    get shuffledQuestions() {
      return world.shuffled;
    },
    isShuffleEnabled: () => world.shuffleOn,
    questionsSig: world.questionsSig,
    questions$: NEVER,
    quizReset$: NEVER,
    currentQuestionIndex$: NEVER,
    selectedQuizSig: signal(null),
    getQuestionsInDisplayOrder: () => world.canonical,
    getCurrentQuizId: () => 'rxjs',
    getCurrentQuestionIndex: () => 0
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
      { provide: TopicQuizTypeRegistry, useValue: { correctCountOf: (t: string) => world.counts.get(t) ?? null } },
      {
        provide: QuizQuestionManagerService,
        useValue: {
          getNumberOfCorrectAnswersText: (n: number, total?: number) => {
            world.bannerCalls.push([n, total]);
            return `(Select ${n} correct answers)`;
          }
        }
      },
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
  const component = fixture.componentInstance;
  return {
    world,
    view: () => component.combinedQuestionDataView() as never,
    text: () => component.questionToDisplayTextView(),
    setPayload: (q) =>
      component.combinedQuestionData.set(q ? ({ question: q, options: q.options, explanation: q.explanation ?? '' } as never) : null),
    setIndex: (i) => component.currentQuestionIndex.set(i),
    setTextSig: (t) => component.questionToDisplaySig.set(t)
  };
}

/** Adapter 2: the extracted factory, wired to a plain fake quiz service and real signals. */
function mountFactory(): Surface {
  const world = makeWorld();
  const payload = signal<never>(null as never);
  const index = signal(0);
  const textSig = signal('');
  const quizService = {
    get questions() {
      return world.shuffleOn && world.shuffled.length > 0 ? world.shuffled : world.canonical;
    },
    get shuffledQuestions() {
      return world.shuffled;
    },
    isShuffleEnabled: () => world.shuffleOn,
    questionsSig: world.questionsSig
  };
  const vm = createQuestionView({
    quizService: quizService as never,
    payload: payload as never,
    currentQuestionIndex: index,
    fallbackText: textSig,
    correctCountOf: (t) => world.counts.get(t) ?? null,
    correctAnswersText: (n, total) => {
      world.bannerCalls.push([n, total]);
      return `(Select ${n} correct answers)`;
    }
  });
  return {
    world,
    view: () => vm.view() as never,
    text: () => vm.text(),
    setPayload: (q) =>
      payload.set((q ? { question: q, options: q.options, explanation: q.explanation ?? '' } : null) as never),
    setIndex: (i) => index.set(i),
    setTextSig: (t) => textSig.set(t)
  };
}

const ADAPTERS: [string, () => Surface][] = [
  ['component', mountComponent],
  ['factory', mountFactory]
];

describe.each(ADAPTERS)('question view model (%s)', (_name, mount) => {
  let s: Surface;
  beforeEach(() => {
    setUrl('/quiz/question/rxjs/1');
    s = mount();
  });
  afterEach(() => setUrl('/'));

  it('no URL question and no payload: the view is null and the text is empty', () => {
    setUrl('/quiz');
    s = mount();
    expect(s.view()).toBeNull();
    expect(s.text()).toBe('');
  });

  it('a matching payload passes through unchanged (same object)', () => {
    setUrl('/quiz/question/rxjs/2');
    s = mount();
    s.setPayload(B);
    expect(s.view()!.question).toBe(B);
    expect(s.view()!.explanation).toBe('bravo-expl');
  });

  it('a STALE payload (Q1) on a deep link to Q3 is replaced by the URL question, options and explanation included', () => {
    setUrl('/quiz/question/rxjs/3');
    s = mount();
    s.setPayload(A);
    const v = s.view()!;
    expect(v.question).toBe(C);
    expect(v.options).toBe(C.options);
    expect(v.explanation).toBe(''); // a missing explanation becomes ''
  });

  it('an empty payload on a question URL synthesizes the URL question', () => {
    setUrl('/quiz/question/rxjs/2');
    s = mount();
    s.setPayload(null);
    expect(s.view()!.question).toBe(B);
  });

  it('the payload match is case- and whitespace-insensitive', () => {
    setUrl('/quiz/question/rxjs/1');
    s = mount();
    const near = { ...A, questionText: '  ALPHA QUESTION ' };
    s.setPayload(near);
    expect(s.view()!.question).toBe(near);
  });

  it('a URL index outside the list, or a question without options, does not override', () => {
    setUrl('/quiz/question/rxjs/9');
    s = mount();
    s.setPayload(A);
    expect(s.view()!.question).toBe(A);
    setUrl('/quiz/question/rxjs/1');
    s.world.canonical = [{ ...A, options: [] }, B, C];
    s.world.questionsSig.set([...s.world.canonical]); // re-evaluate
    expect(s.view()!.question).toBe(A);
  });

  it('SHUFFLED: the URL rule uses display order (questions getter), and the shuffle rule then picks shuffled[currentIndex]', () => {
    s.world.shuffleOn = true;
    s.world.shuffled = [C, A, B];
    setUrl('/quiz/question/rxjs/1');
    s.setPayload(A); // stale canonical Q1 while display Q1 is C
    s.world.questionsSig.set([C, A, B]);
    expect(s.view()!.question).toBe(C); // URL rule: display index 0 is C
    // On a non-question path the shuffle rule alone applies, by the component index.
    setUrl('/quiz');
    s.setIndex(2);
    s.setPayload(A);
    expect(s.view()!.question).toBe(B);
    s.setIndex(1);
    expect(s.view()!.question).toBe(A);
    expect(s.view()!.options).toBe(A.options);
  });

  it('shuffle enabled but no shuffled list yet: the payload passes through', () => {
    setUrl('/quiz');
    s = mount();
    s.world.shuffleOn = true;
    s.world.shuffled = [];
    s.setPayload(B);
    s.world.questionsSig.set([...s.world.canonical]);
    expect(s.view()!.question).toBe(B);
  });

  it('LATE LOADING: the view recomputes when the questions signal fires, even though it reads the list non-reactively', () => {
    setUrl('/quiz/question/rxjs/2');
    s.world.canonical = [];
    s.world.questionsSig.set([]);
    s.setPayload(null);
    expect(s.view()).toBeNull();
    s.world.canonical = [A, B, C];
    s.world.questionsSig.set([A, B, C]); // data arrives
    expect(s.view()!.question).toBe(B);
  });

  it('the view recomputes on a payload change and on a component index change (shuffle)', () => {
    setUrl('/quiz');
    s = mount();
    s.world.shuffleOn = true;
    s.world.shuffled = [C, B, A];
    s.setPayload(A);
    s.setIndex(0);
    s.world.questionsSig.set([C, B, A]);
    expect(s.view()!.question).toBe(C);
    s.setIndex(2);
    expect(s.view()!.question).toBe(A);
  });

  describe('question text and the correct-answers banner', () => {
    beforeEach(() => {
      setUrl('/quiz/question/rxjs/1');
      s = mount();
      s.setPayload(A);
    });

    it('single-answer or undeclared count: the plain trimmed text, no banner, no manager call', () => {
      s.world.counts.set('Alpha question', 1);
      expect(s.text()).toBe('Alpha question');
      s.world.counts.delete('Alpha question');
      s.world.questionsSig.set([...s.world.canonical]);
      expect(s.text()).toBe('Alpha question');
      expect(s.world.bannerCalls).toEqual([]);
    });

    it('a declared count above 1 appends the banner span with the option count passed through', () => {
      s.world.counts.set('Alpha question', 2);
      s.world.questionsSig.set([...s.world.canonical]);
      expect(s.text()).toBe('Alpha question <span class="correct-count">(Select 2 correct answers)</span>');
      expect(s.world.bannerCalls.at(-1)).toEqual([2, 3]);
    });

    it('with no view the text falls back to questionToDisplaySig; blank text gives an empty string', () => {
      setUrl('/quiz');
      s = mount();
      s.setPayload(null);
      s.setTextSig('  Fallback text ');
      expect(s.text()).toBe('Fallback text');
      s.setTextSig('   ');
      expect(s.text()).toBe('');
    });

    it('the count is looked up by the DISPLAYED text, so a shuffled question gets its own banner', () => {
      s.world.shuffleOn = true;
      s.world.shuffled = [C, A, B];
      s.world.counts.set('Charlie question', 3);
      s.world.questionsSig.set([C, A, B]);
      s.setIndex(0);
      expect(s.text()).toContain('Charlie question <span class="correct-count">(Select 3 correct answers)</span>');
    });
  });
});
