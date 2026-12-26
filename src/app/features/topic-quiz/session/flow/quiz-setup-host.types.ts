import type { ActivatedRoute } from '@angular/router';
import type { ChangeDetectorRef, DestroyRef, Signal, WritableSignal } from '@angular/core';
import type { Option, QuestionPayload, Quiz, QuizQuestion, SelectedOption } from '@shared/models';
import type { MatTooltip } from '@angular/material/tooltip';
import type { Observable, Subscription } from 'rxjs';
import type { QuizQuestionComponent } from '@features/topic-quiz/session/components/question/quiz-question/quiz-question.component';
import type { SharedOptionComponent } from '@features/topic-quiz/session/components/question/answer/shared-option-component/shared-option.component';

/**
 * What the extracted services use of QuizComponent (the typed host pattern). It exists so the services depend on this contract and not on the
 * component class, which imports them: that removes a type-only import cycle. QuizComponent is assignable to it, and adding a member the
 * services need is a one-line change here.
 */
export interface QuizSetupHost {
  _lastClickTime: number;
  _lastOptionId: number;
  _processingOptionClick: boolean;
  activatedRoute: ActivatedRoute;
  advanceToNextQuestion: () => Promise<void>;
  advanceToPreviousQuestion: () => Promise<void>;
  advanceToResults: () => void;
  answeredQuestionIndices: Set<number>;
  cdRef: ChangeDetectorRef;
  checkScrollIndicator: () => void;
  combinedQuestionData: WritableSignal<QuestionPayload | null>;
  currentQuestion: WritableSignal<QuizQuestion | null>;
  currentQuestionIndex: WritableSignal<number>;
  destroyRef: DestroyRef;
  explanationToDisplay: WritableSignal<string>;
  getDotClass: (index: number) => string;
  getSelectionsForQuestion: (index: number) => SelectedOption[];
  hasOptionsLoaded: WritableSignal<boolean>;
  isNavigatedByUrl: WritableSignal<boolean>;
  isQuizDataLoaded: WritableSignal<boolean>;
  isQuizLoaded: WritableSignal<boolean>;
  lastLoggedIndex: number;
  markQuestionAnswered: (index: number) => void;
  navigatingToResults: WritableSignal<boolean>;
  nextButtonEnabled: Signal<boolean>;
  nextButtonTooltip: Signal<MatTooltip | undefined>;
  optionsToDisplaySig: WritableSignal<Option[]>;
  previousIndex: WritableSignal<number | null>;
  progressSig: WritableSignal<number>;
  questionIndex: WritableSignal<number>;
  questionToDisplaySig: WritableSignal<string>;
  questions: WritableSignal<QuizQuestion[]>;
  questions$: Observable<QuizQuestion[]>;
  questionsArray: WritableSignal<QuizQuestion[]>;
  quiz: WritableSignal<Quiz | null>;
  quizAlreadyInitialized: WritableSignal<boolean>;
  quizId: WritableSignal<string>;
  quizQuestionComponent: Signal<QuizQuestionComponent | undefined>;
  sharedOptionComponent: Signal<SharedOptionComponent | undefined>;
  shouldRenderOptions: WritableSignal<boolean>;
  shouldShowNextButton: Signal<boolean>;
  shouldShowResultsButton: boolean;
  subscriptions: Subscription;
  totalQuestions: WritableSignal<number>;
  updateDotStatus: (index: number) => void;
}

/**
 * What each extracted service actually uses of the host, so none of them depends on the whole contract (type-only: the same members, with the
 * same types, picked from QuizSetupHost, so nothing is declared twice). QuizSetupService is the facade the component hands itself to and
 * it delegates to both, so it keeps the full QuizSetupHost; its delegating methods take the narrower type of the service they forward to.
 * The compiler enforces these lists: a service that starts using another member fails to compile until the member is added here.
 */
export type QuizSetupDataHost = Pick<
  QuizSetupHost,
    'activatedRoute'
  | 'cdRef'
  | 'combinedQuestionData'
  | 'currentQuestion'
  | 'currentQuestionIndex'
  | 'destroyRef'
  | 'explanationToDisplay'
  | 'hasOptionsLoaded'
  | 'isQuizDataLoaded'
  | 'isQuizLoaded'
  | 'optionsToDisplaySig'
  | 'previousIndex'
  | 'questionIndex'
  | 'questionToDisplaySig'
  | 'questions'
  | 'questions$'
  | 'questionsArray'
  | 'quiz'
  | 'quizAlreadyInitialized'
  | 'quizId'
  | 'quizQuestionComponent'
  | 'shouldRenderOptions'
  | 'subscriptions'
  | 'totalQuestions'
>;

export type QuizSetupRouteHost = Pick<
  QuizSetupHost,
    'activatedRoute'
  | 'cdRef'
  | 'combinedQuestionData'
  | 'currentQuestion'
  | 'currentQuestionIndex'
  | 'destroyRef'
  | 'explanationToDisplay'
  | 'isNavigatedByUrl'
  | 'isQuizDataLoaded'
  | 'isQuizLoaded'
  | 'lastLoggedIndex'
  | 'navigatingToResults'
  | 'optionsToDisplaySig'
  | 'previousIndex'
  | 'progressSig'
  | 'questionIndex'
  | 'questionToDisplaySig'
  | 'questionsArray'
  | 'quiz'
  | 'quizId'
  | 'shouldRenderOptions'
  | 'totalQuestions'
  | 'updateDotStatus'
>;
