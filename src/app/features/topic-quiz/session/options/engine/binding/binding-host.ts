import type { Signal, WritableSignal } from '@angular/core';

import type { FeedbackProps, Option, QuizQuestion, SelectedOption } from '@shared/models';
import type { OptionBindings } from '@features/topic-quiz/session/models/OptionBindings.model';

/**
 * What SharedOptionBindingService reads from and writes to the component, in four small roles instead of one untyped `comp: any`. Each role is what one part of the
 * service uses, so the parts can be moved out and typed with only their own role. The component is checked against the combined type at compile time.
 */

/** The bindings and options the template renders, and the change-detection handle. */
export interface BindingStateHost {
  readonly optionBindings: WritableSignal<OptionBindings[]>;
  optionsToDisplay: Option[];
  readonly cdRef: { markForCheck(): void; detectChanges(): void };
  readonly currentQuestion: Signal<QuizQuestion | null>;
  readonly hasUserClicked: Signal<boolean>;
  readonly freezeOptionBindings: Signal<boolean>;
  resolveCurrentQuestionIndex(): number;
  getActiveQuestionIndex(): number;
  _multiSelectByQuestion: Map<number, Set<number>>;
}

/** What restoring an answered question after a refresh or revisit touches. */
export interface RehydrationHost extends BindingStateHost {
  computeDisabledState(option: Option, index: number): boolean;
  rebuildShowFeedbackMapFromBindings(): void;
}

/** What the inline-feedback lookup and the feedback display touch. */
export interface FeedbackConfigHost extends BindingStateHost {
  _correctIndicesByQuestion: Map<number, number[]>;
  _feedbackDisplay: { idx: number; optionId?: number | null; config: FeedbackProps } | null;
  feedbackConfigs: { [key: string]: FeedbackProps };
  lastFeedbackOptionId: number | string;
  readonly isMultiMode: boolean;
  type: 'single' | 'multiple';
  keyOf(option: Option, index: number): string;
  getQuestionAtDisplayIndex(displayIndex: number): QuizQuestion | null;
  readonly showFeedback: WritableSignal<boolean>;
  readonly timerExpiredForQuestion: Signal<boolean>;
}

/** What building one option's shared config touches. */
export interface SharedConfigHost extends BindingStateHost {
  readonly correctMessage: Signal<string>;
  readonly selectedOption: Signal<Option | null>;
  readonly selectedOptionIndex: Signal<number | null>;
  readonly highlightCorrectAfterIncorrect: Signal<boolean>;
  readonly shouldResetBackground: Signal<boolean>;
  readonly showFeedback: WritableSignal<boolean>;
  readonly timerExpiredForQuestion: Signal<boolean>;
  showFeedbackForOption: { [key: string | number]: boolean };
  timeoutCorrectOptionKeys: Set<string>;
  lastProcessedQuestionIndex: number;
  readonly isMultiMode: boolean;
  resolveInteractionType(): 'single' | 'multiple';
}

/** What generating, synchronising and flagging bindings touches. */
export interface GenerationHost extends BindingStateHost {
  currentQuestionIndex: number;
  readonly questionIndex: Signal<number | null>;
  readonly optionBindingsQuestionIndex: WritableSignal<number | null>;
  readonly optionBindingsInitialized: WritableSignal<boolean>;
  readonly showOptions: WritableSignal<boolean>;
  readonly viewReady: WritableSignal<boolean>;
  readonly renderReady: WritableSignal<boolean>;
  readonly renderReadyChange: { emit(value: boolean): void };
  readonly forceDisableAll: WritableSignal<boolean>;
  readonly clickService: { updateBindingSnapshots(comp: any): void };
  /** Set by the service after the first build; not declared by the component. */
  optionsReady?: boolean;
  /** Not declared by the component, so the lookup that reads it is always skipped (see the audit note). */
  readonly quizStateService?: { hasClickedInSession?(questionIndex: number): boolean };
  readonly highlightCorrectAfterIncorrect: Signal<boolean>;
  readonly shouldResetBackground: Signal<boolean>;
  showFeedbackForOption: { [key: string | number]: boolean };
  readonly showFeedback: WritableSignal<boolean>;
  highlightedOptionIds: Set<number | string>;
  selectedOptionHistory: (number | string)[];
  selectedOptionMap: Map<number | string, boolean>;
  feedbackConfigs: { [key: string]: FeedbackProps };
  computeDisabledState(option: Option, index: number): boolean;
  resolveInteractionType(): 'single' | 'multiple';
  resolveDisplayIndex(questionIndex: number): number;
  deferHighlightUpdate(callback: () => void): void;
  emitExplanation(questionIndex: number, skipGuard?: boolean): void;
  handleOptionClick(option: SelectedOption | Option, index: number, checked?: boolean, wasReselected?: boolean): unknown;
  updateSelections(rawSelectedId: number | string): void;
  getOptionBindings(option: Option, index: number, isSelected?: boolean): OptionBindings;
  markRenderReady(reason?: string): void;
  rehydrateUiFromState(reason: string): void;
  readonly isMultiMode: boolean;
  type: 'single' | 'multiple';
}

/** The whole host as the service's public methods receive it. */
export type BindingHost = RehydrationHost & FeedbackConfigHost & SharedConfigHost & GenerationHost;
