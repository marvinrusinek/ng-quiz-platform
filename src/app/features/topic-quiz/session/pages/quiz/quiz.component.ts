import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  OnInit,
  signal,
  viewChild,
  ViewEncapsulation
} from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { QuizBannerService } from '@features/topic-quiz/session/data/quiz-banner.service';
import { NgClass } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { Observable, Subscription } from 'rxjs';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltip, MatTooltipModule } from '@angular/material/tooltip';

import {
  Option,
  QuestionPayload,
  Quiz,
  QuizQuestion
} from '@shared/models';

import { NextButtonStateService } from '@features/topic-quiz/session/state/next-button-state.service';
import { QuizDotStatusService } from '@features/topic-quiz/session/flow/quiz-dot-status.service';
import { QuizNavigationService } from '@features/topic-quiz/session/flow/quiz-navigation.service';
import { QuizPersistenceService } from '@features/topic-quiz/session/state/quiz-persistence.service';
import { QuizProgress } from '@features/topic-quiz/session/state/quiz-progress';
import { questionIndexFromPath } from '@features/topic-quiz/session/state/results-visibility';
import { QuizProgressionService } from '@features/topic-quiz/session/flow/quiz-progression.service';
import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { TopicQuizTypeRegistry } from '@features/topic-quiz/session/services/api/topic-quiz-type-registry.service';
import { QuizQuestionManagerService } from '@features/topic-quiz/session/flow/quizquestionmgr.service';
import { QuestionVerdictService } from '@features/topic-quiz/session/services/verdict/question-verdict.service';
import { AnswerAnnouncementCoordinatorService } from '@features/topic-quiz/session/services/shared-option/answer-announcement-coordinator.service';
import { QuizSetupService } from '@features/topic-quiz/session/flow/quiz-setup.service';
import { QuizStateService } from '@features/topic-quiz/session/state/quizstate.service';
import { SelectedOptionService } from '@features/topic-quiz/session/state/selectedoption.service';
import { SelectionMessageService } from '@features/topic-quiz/session/services/selection-message/selection-message.service';
import { TimerService } from '@features/topic-quiz/session/services/timer/timer.service';

import { QuizContentComponent } from './quiz-content/quiz-content.component';
import { QuizHeaderComponent } from './quiz-header/quiz-header.component';
import { QuizQuestionComponent } from '../../components/question/quiz-question/quiz-question.component';
import { ScoreboardComponent } from '../../components/scoreboard/scoreboard.component';
import { IntroExposedTextDirective } from '@shared/ui/intro-exposed-text/intro-exposed-text.directive';
import { CodeSnippetComponent } from '@shared/ui/code-snippet/code-snippet.component';
import { SharedOptionComponent } from '../../components/question/answer/shared-option-component/shared-option.component';


import { ChangeRouteAnimation } from '@features/topic-quiz/animations/animations';
import { swallow } from '@shared/utils/error-logging';
import { trackQuizDocumentTitle } from './quiz-document-title';
import { QuizScrollIndicatorDirective } from './quiz-scroll-indicator.directive';
import { createProgressionView } from './progression-view';
import { createQuestionView } from './question-view';
import { createQuestionCommands } from './question-commands';
import { createQuizFocusController } from './quiz-focus-controller';
import { createResultsGate } from './results-gate';
import { VerdictNoticeComponent } from '../../components/verdict-notice/verdict-notice.component';


@Component({
  selector: 'aqp-quiz-component',
  standalone: true,
  imports: [
    NgClass,
    MatCardModule,
    MatIconModule,
    MatTooltipModule,
    QuizQuestionComponent,
    QuizHeaderComponent,
    QuizContentComponent,
    ScoreboardComponent,
    CodeSnippetComponent,
    VerdictNoticeComponent,
    IntroExposedTextDirective
  ],
  templateUrl: './quiz.component.html',
  styleUrls: ['./quiz.component.scss'],
  animations: [ChangeRouteAnimation.changeRoute],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:keydown)': 'onGlobalKey($event)',
    '(window:focus)': 'onWindowFocus()'
  },
  hostDirectives: [QuizScrollIndicatorDirective]
})
export class QuizComponent implements OnInit, AfterViewInit {
  // ── injects ─────────────────────────────────────────────────────
  private readonly dialog = inject(MatDialog);
  private readonly bannerService = inject(QuizBannerService);
  private readonly dotStatusService = inject(QuizDotStatusService);
  private readonly nextButtonStateService = inject(NextButtonStateService);
  private readonly quizNavigationService = inject(QuizNavigationService);
  private readonly quizPersistence = inject(QuizPersistenceService);
  private readonly progressionService = inject(QuizProgressionService);
  public readonly quizService = inject(QuizService);
  private readonly topicQuizTypeRegistry = inject(TopicQuizTypeRegistry);
  private readonly quizQuestionManagerService = inject(
    QuizQuestionManagerService
  );
  private readonly verdicts = inject(QuestionVerdictService);
  private readonly quizSetupService = inject(QuizSetupService);
  public readonly quizStateService = inject(QuizStateService);
  private readonly selectedOptionService = inject(SelectedOptionService);
  private readonly selectionMessageService = inject(SelectionMessageService);
  private readonly timerService = inject(TimerService);
  public readonly activatedRoute = inject(ActivatedRoute);
  public readonly cdRef = inject(ChangeDetectorRef);
  public readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly answerAnnouncementCoordinator = inject(
    AnswerAnnouncementCoordinatorService
  );

  /**
   * The document title captured the FIRST time this instance ever applies
   * a quiz-specific title — the real pre-quiz value (normally the static
   * "Angular Quiz Platform" from index.html), restored on destroy. Captured
   * only once (never overwritten by a later quiz-title write) so a genuine
   * quiz-to-quiz change mid-instance still restores to the true original,
   * not to an intermediate quiz title.
   */

  // ── viewChilds ──────────────────────────────────────────────────
  readonly quizQuestionComponent = viewChild(QuizQuestionComponent);
  readonly quizHeader = viewChild(QuizHeaderComponent);
  // Pre-existing, independently broken: `<aqp-shared-option>` lives several
  // component-template boundaries below this one (QuizComponent -> ... ->
  // AnswerComponent -> SharedOptionComponent), so a viewChild query from
  // here can never resolve it — confirmed live, not assumed. Kept only
  // because quiz-setup.service.ts's restart flow still references it
  // (`host.sharedOptionComponent?.()?.generateOptionBindings()`, itself
  // therefore already a silent no-op); out of scope for the navigation-
  // speech fix this field's removal would otherwise be part of.
  readonly sharedOptionComponent = viewChild(SharedOptionComponent);
  readonly nextButtonTooltip = viewChild<MatTooltip>('nextButton');
  private readonly nextButtonEl =
    viewChild<ElementRef<HTMLButtonElement>>('nextBtnEl');
  private readonly showResultsButtonEl =
    viewChild<ElementRef<HTMLButtonElement>>('showResultsBtn');

  /**
   * Focus follows a CORRECT answer to the button that moves on: Next, or Show Results on the final question. A hand-off only: nothing
   * advances. The same pattern as Weak Areas Practice (a resolution seen on this visit, focus once, in the render hook, no timer), with
   * Topic Quiz's own rules:
   *  - only a backend-CONFIRMED correct resolution (single answer correct, or every required answer of a multi-answer question); a
   *    partial selection, a wrong answer and a timer expiry never move focus;
   *  - only for an answer given on THIS visit (`wasInteractedThisVisit`), or for a browser RELOAD of this very question whose restored
   *    verdict is already correct (focus is restored once the arrival focus is in place). A revisit (Previous / Next / dots) and a typed
   *    or bookmarked URL are neither, so they never move focus;
   *  - for an answer given now, only after the outcome has been ANNOUNCED (the persistent announcer's next delivery), so the feedback /
   *    explanation is not talked over by the button name (a reload has no new outcome to announce);
   *  - the destination must be enabled (Next) or shown and allowed (Show Results);
   *  - once per resolution: the latch is released when the question is no longer resolved-correct (restart, new attempt).
   */
  /**
   * The persistent visual cue on Next / Show Results (a gentle CSS pulse, see quiz.component.scss): ON while this question is
   * backend-confirmed CORRECT, or EXPIRED, and its way forward is open. Derived entirely from signals that already exist (the verdict, the timer,
   * the buttons' own enabled rules), so nothing new is stored and it comes back by itself when a refresh restores the verdict. It does
   * not depend on keyboard focus, and a wrong answer, a partial selection or a timer expiry never turn it on.
   */
  advanceCue(): boolean {
    const state = this.currentVerdictState();
    const resolvedCorrect =
      state?.phase === 'resolved' && state.isResolvedCorrect === true;
    // TODO #81: an EXPIRED question (a normal expiry, or the expiry restored after a refresh) also marks its open way forward. A wrong or partial selection
    // while the timer is running, a pending check and a verification error never do.
    const expired = state?.phase === 'expired';
    if (!resolvedCorrect && !expired) return false;
    if (resolvedCorrect && this.currentQuestionTimerExpired()) return false;
    return this.shouldShowNextButton()
      ? this.nextButtonEnabled()
      : this.shouldShowResultsButton && this.resultsButtonEnabled;
  }

  // The projected question heading (declared in THIS component's own
  // template at quiz.component.html, even though it ends up rendered
  // inside QuizContentComponent's projection slot).
  readonly qTextHeading = viewChild<ElementRef<HTMLHeadingElement>>('qText');

  // ── remaining variables ─────────────────────────────────────────
  readonly currentQuestion = signal<QuizQuestion | null>(null);
  readonly quiz = signal<Quiz | null>(null);
  readonly quizId = signal<string>('');
  readonly questions = signal<QuizQuestion[]>([]);
  readonly questionsArray = signal<QuizQuestion[]>([]);
  readonly questionsList = this.quizService.questionsSig;
  readonly selectionMessage = this.selectionMessageService.selectionMessageSig;

  /** Resend the failed check for the current question. No-op unless it actually failed. */
  retryVerdictCheck(): void {
    this.selectedOptionService.retryVerdict(this.currentQuestionIndex());
  }
  combinedQuestionData = signal<QuestionPayload | null>(null);
  readonly questionIndex = signal<number>(0);
  readonly currentQuestionIndex = signal<number>(0);
  readonly totalQuestions = signal<number>(0);
  /** The answered-question set and the progress percentage of this quiz page (one instance per component). */
  readonly progressTracker = new QuizProgress();
  questionToDisplaySig = signal<string>('');
  readonly optionsToDisplaySig = signal<Option[]>([]);
  readonly explanationToDisplay = signal<string>('');
  readonly isQuizLoaded = signal<boolean>(false);
  readonly isQuizDataLoaded = signal<boolean>(false);
  public isQuizRenderReadySig = signal<boolean>(false);
  public readonly shouldRenderOptions = signal<boolean>(false);
  readonly previousIndex = signal<number | null>(null);
  readonly isNavigatedByUrl = signal<boolean>(false);
  readonly navigatingToResults = signal<boolean>(false);
  // ── Progression view model ───────────────────────────────────────
  // Whether Next / Show Results may be used, the verdict notice and the timeout announcement (see progression-view.ts). Created after the
  // signals it reads; the members below keep their public names so the template, the host contract and the effects are unchanged.
  private readonly progression = createProgressionView({
    quizService: this.quizService,
    verdicts: this.verdicts,
    timer: this.timerService,
    nextButtonEnabled: () => this.nextButtonStateService.isButtonEnabled(),
    timeoutExplanation: () => this.answerAnnouncementCoordinator.timeoutExplanation(),
    currentQuestionIndex: this.currentQuestionIndex,
    quizId: this.quizId
  });
  private readonly currentVerdictState = this.progression.verdictState;
  readonly currentVerdictBlocksProgression = this.progression.blocksProgression;
  readonly finalQuestionCanSubmit = this.progression.finalQuestionCanSubmit;
  readonly isLiveTimerExpiryForCurrentQuestion = this.progression.liveTimerExpiry;
  readonly timeoutExplanationSpoken = this.progression.timeoutExplanationSpoken;
  readonly verdictNotice = this.progression.verdictNotice;
  readonly nextButtonEnabled = this.progression.nextEnabled;
  private currentQuestionTimerExpired(): boolean {
    return this.progression.timerExpired();
  }

  private readonly questionView = createQuestionView({
    quizService: this.quizService,
    payload: this.combinedQuestionData,
    currentQuestionIndex: this.currentQuestionIndex,
    fallbackText: this.questionToDisplaySig,
    correctCountOf: (text) => this.topicQuizTypeRegistry.correctCountOf(text),
    correctAnswersText: (count, optionCount) =>
      this.quizQuestionManagerService.getNumberOfCorrectAnswersText(count, optionCount)
  });
  readonly combinedQuestionDataView = this.questionView.view;
  readonly questionToDisplayTextView = this.questionView.text;

  private readonly resultsGate = createResultsGate({
    quizService: this.quizService,
    quizId: this.quizId,
    routeQuizId: () => this.activatedRoute.snapshot.paramMap.get('quizId'),
    totalQuestions: this.totalQuestions,
    currentQuestionIndex: this.currentQuestionIndex,
    effectiveQuestionIndex: () => this.getEffectiveQuestionIndex(),
    urlQuestionIndex: () => this.getUrlQuestionIndex(),
    blockedByVerdicts: this.progression.resultsBlockedByVerdicts,
    finalQuestionCanSubmit: this.progression.finalQuestionCanSubmit,
    selectionMessage: this.selectionMessage,
    hasUserInteracted: (index) =>
      this.quizStateService._hasUserInteracted?.has(index) ?? false,
    forceNextButtonMessage: (index, options) =>
      this.selectionMessageService.forceNextButtonMessage(index, options),
    markForCheck: () => this.cdRef.markForCheck(),
    navigatingToResults: this.navigatingToResults,
    finishAttemptAndGoToResults: (args) =>
      this.quizNavigationService.finishAttemptAndGoToResults(args)
  });


  private readonly questionCommands = createQuestionCommands({
    quizService: this.quizService,
    progression: this.progressionService,
    dialog: this.dialog,
    blocksProgression: this.progression.blocksProgression,
    currentQuestionIndex: this.currentQuestionIndex,
    quizId: this.quizId,
    totalQuestions: this.totalQuestions,
    advanceQuestion: (direction) =>
      this.quizSetupService.advanceQuestion(this, direction),
    resetQuiz: () => this.quizSetupService.restartQuiz(this)
  });
 
  private readonly focusController = createQuizFocusController({
    injector: this.injector,
    currentQuestionIndex: () => this.currentQuestionIndex(),
    verdictState: () => this.currentVerdictState(),
    announcementSeq: () => this.answerAnnouncementCoordinator.announcementSeq(),
    announceQuestionArrival: () =>
      this.answerAnnouncementCoordinator.announceQuestionArrival(),
    timerExpired: () => this.currentQuestionTimerExpired(),
    liveTimerExpiry: () => this.isLiveTimerExpiryForCurrentQuestion(),
    wasInteractedThisVisit: (index) =>
      this.quizStateService.wasInteractedThisVisit(index),
    directEntryIndex: () => this.quizNavigationService.directEntryIndexSig(),
    questionView: () => this.combinedQuestionDataView(),
    shouldShowNextButton: () => this.shouldShowNextButton(),
    nextEnabled: () => this.nextButtonEnabled(),
    resultsAvailable: () =>
      this.shouldShowResultsButton && this.resultsButtonEnabled,
    nextButton: () => this.nextButtonEl()?.nativeElement,
    showResultsButton: () => this.showResultsButtonEl()?.nativeElement,
    questionText: () => this.qTextHeading()?.nativeElement,
    header: () => this.quizHeader()
  });
 // ── Template getters ──────────────────────────────────────────
  readonly showPaging = computed(
    () => this.isQuizDataLoaded() && this.totalQuestions() > 0
  );

  readonly shouldShowPrevButton = computed(
    () => this.getEffectiveQuestionIndex() > 0
  );

  readonly shouldShowRestartButton = computed(() => {
    const idx = this.getEffectiveQuestionIndex();
    const serviceCount = this.quizService.questions?.length || 0;
    const effectiveTotal = Math.max(this.totalQuestions(), serviceCount);
    return idx > 0 && idx <= effectiveTotal - 1;
  });

  readonly shouldShowNextButton = computed(() => {
    const serviceCount = this.quizService.questions?.length || 0;
    const effectiveTotal = Math.max(this.totalQuestions(), serviceCount);
    return this.getEffectiveQuestionIndex() < effectiveTotal - 1;
  });

  questions$: Observable<QuizQuestion[]> = this.quizService.questions$;
  subscriptions: Subscription = new Subscription();
  public questionToDisplay$ = toObservable(this.questionToDisplayTextView);
  displayState$ = this.quizStateService.displayState$;
  lastLoggedIndex = -1;

  constructor() {
    this.quizSetupService.wireConstructor(this);

    // Re-assert SHOW_RESULTS_MSG when the user lands back on the last question
    // from Results. Runs as the index/total signals settle after the rebuild.
    effect(() => this.resultsGate.restoreMessageOnReturn());

    // The browser tab title for a Topic Quiz in progress (restored when this component is destroyed).
    trackQuizDocumentTitle(() => this.quizService.selectedQuizSig()?.milestone);


    this.focusController.startArrival();

    this.destroyRef.onDestroy(() => {
      this.quizSetupService.runOnDestroy(this);
    });
  }

  async ngOnInit(): Promise<void> {
    return this.quizSetupService.runOnInit(this);
  }

  async ngAfterViewInit(): Promise<void> {
    return this.quizSetupService.runAfterViewInit(this);
  }

  async onGlobalKey(event: KeyboardEvent): Promise<void> {
    return this.quizSetupService.runOnGlobalKey(this, event);
  }

  onWindowFocus(): void {
    if (!this.quizStateService.isLoading()) {
      const idx = this.quizService.getCurrentQuestionIndex();
      const total = this.totalQuestions();
      if (idx >= 0 && idx < total) {
        this.bannerService.updateBadgeText(idx + 1, total);
      }
      this.cdRef.markForCheck();
    }
  }

  /**
   * Is a score-relevant verdict still pending, or failed?
   *
   * Delegates to the verdict service, which owns the state — scoring readiness
   * must not be re-derived per call site or the two gates could disagree.
   */
  // Results: shown AND enabled once the LAST question's own answer is backend-verified (see results-gate.ts).
  public get resultsButtonEnabled(): boolean {
    return this.resultsGate.eligible();
  }

  public get shouldShowResultsButton(): boolean {
    return this.resultsGate.visible();
  }

  /** 0-based question index straight off the URL, or -1 when unavailable. */
  private getUrlQuestionIndex(): number {
    try {
      return questionIndexFromPath(window.location.pathname);
    } catch (err: unknown) {
      swallow('quiz.component#getUrlQuestionIndex', err);
      return -1;
    }
  }

  public async advanceToNextQuestion(): Promise<void> {
    await this.questionCommands.next();
  }

  public async advanceToPreviousQuestion(): Promise<void> {
    await this.questionCommands.previous();
  }

  public advanceToResults(): void {
    this.resultsGate.advance();
  }

  restartQuiz(): void {
    this.questionCommands.restart();
  }

  // ── Progress / dots ────────────────────────────────────────────
  updateProgressValue(): void {
    this.progressTracker.refresh(this.totalCount, this.quizId());
    this.cdRef.markForCheck();
  }

  /**
   * Marks a question as answered. Always recomputes progress from the
   * authoritative selectedOptionsMap (every entry with selections counts
   * as answered). This bypasses brittle index-passing through several
   * layers — the progress %% no longer depends on `index` matching the
   * caller's understanding of the current question.
   */
  public markQuestionAnswered(index: number): void {
    this.progressTracker.markAnswered(
      index,
      this.quizService?.currentQuestionIndex,
      () => this.selectedOptionService?.selectedOptionsMap
    );
    this.updateProgressValue();
  }

  getQuestionStatus(
    index: number,
    options?: { forceRecompute?: boolean }
  ): 'correct' | 'wrong' | 'pending' {
    return this.dotStatusService.getQuestionStatusSimple({
      index,
      ...this._dotParams,
      options
    });
  }

  updateDotStatus(index: number): void {
    this.dotStatusService.timerExpiredUnanswered.delete(index);
    let status = this.getQuestionStatus(index, { forceRecompute: true });

    // Override with confirmed click status when it's more authoritative
    const confirmed =
      this.selectedOptionService.clickConfirmedDotStatus.get(index);
    if (confirmed === 'correct' || confirmed === 'wrong') {
      if (
        status === 'pending' ||
        (status === 'wrong' && confirmed === 'correct')
      ) {
        status = confirmed;
      }
    }

    this.dotStatusService.dotStatusCache.set(index, status);
    this.cdRef.markForCheck();
  }

  getDotClass(index: number): string {
    return this.dotStatusService.getDotClassSimple({
      index,
      ...this._dotParams
    });
  }

  // True only when this question's countdown ran out with no answer
  // committed — distinct from the generic 'pending' (unanswered) state.
  isDotTimedOut(index: number): boolean {
    return (
      this.dotStatusService.timerExpiredUnanswered.has(index) ||
      this.dotStatusService.isExpiredUnanswered(this.quizId(), index)
    );
  }

  navigateToDot(index: number): void {
    if (!this.isDotClickable(index)) return;
    // A dot opens EXACTLY the question it names, including unanswered questions ahead. The click already passed `isDotClickable`
    // (the same gate as Next), so the target is recorded as reached for this attempt; QuizGuard then accepts the route instead of
    // redirecting it to the next unlocked question. Skipped questions in between stay untouched: no answer, verdict or score.
    if (index > this.currentQuestionIndex()) this.questionCommands.unlock(index + 1);
    this.dotStatusService.clearForIndex(index);
    this.selectedOptionService.lastClickedCorrectByQuestion.clear();
    this.quizPersistence.clearPersistedDotStatus(this.quizId(), index);
    this.selectedOptionService.resetLocksForQuestion(index);
    // Route through the navigation service (same path as Next/Prev) so the
    // destination question is fetched and EMITTED — a raw router.navigate only
    // changes the URL and leaves the displayed question unchanged.
    void this.quizNavigationService
      .navigateToQuestion(index)
      .then(() => this.questionCommands.scrollToTop());
  }

  /**
   * A pagination dot opens exactly the question it names, forward or backward, whether or not the current question is answered.
   * The answer/timer restriction belongs to Next (`currentVerdictBlocksProgression`), not to skipping with the dots. Only question
   * bounds apply. Leaving a question mid-check or after a failed check is safe: the verification stays attached to its own question,
   * the failure stays recoverable there, and Results stays unavailable until it is retried.
   */
  isDotClickable(index: number): boolean {
    const total = Math.max(
      this.totalQuestions(),
      this.quizService.questions?.length ?? 0
    );
    return (
      Number.isInteger(index) && index >= 0 && (total <= 0 || index < total)
    );
  }

  // Read the URL question index — used as a fallback when
  // this.currentQuestionIndex hasn't propagated yet during URL/dot
  // navigation. The button-visibility getters depend on the index
  // matching the URL, otherwise Prev/Restart/Show-Results all
  // disappear on direct URL nav to a non-Q1 question.
  private getEffectiveQuestionIndex(): number {
    const signalIdx = this.currentQuestionIndex();

    // The URL is authoritative. On a component rebuilt by a navigation that
    // created it (browser Back from Results, or a direct deep link) the
    // NavigationEnd that carries the index can fire before this component's
    // route subscription exists, leaving `currentQuestionIndex` at 0. Every
    // nav-button computed reads this, which is why a stale 0 kept the Next
    // button visible on the last question.
    const urlIdx = this.getUrlQuestionIndex();
    if (urlIdx < 0) return signalIdx;

    const total = Math.max(
      this.totalQuestions(),
      this.quizService.questions?.length || 0
    );
    if (total > 0 && urlIdx >= total) return signalIdx;

    return urlIdx;
  }

  private get totalCount(): number {
    return this.dotStatusService.computeTotalCount(
      this.totalQuestions(),
      this.quizService.questions?.length || 0,
      this.quiz()?.questions?.length || 0
    );
  }

  private get _dotParams() {
    return {
      quizId: this.quizId(),
      currentQuestionIndex: this.currentQuestionIndex(),
      optionsToDisplay: this.optionsToDisplaySig(),
      currentQuestion: this.currentQuestion(),
      questionsArray: this.questionsArray()
    };
  }
}
