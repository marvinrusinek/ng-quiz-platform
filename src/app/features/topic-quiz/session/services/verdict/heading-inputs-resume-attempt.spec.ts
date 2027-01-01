import { QuestionType } from '@shared/models';
import { buildHeadingInputs } from './heading-inputs';
import { deriveHeadingHtml, shouldShowFet } from './heading-model';

/**
 * A typed / pasted URL (a full page load of type `navigate`) inside an attempt that is still IN PROGRESS in this tab restores the answered state like a reload
 * does (TODO #80: options, score, dots). Its explanation used to stay hidden (the November 22 rule: every direct entry opens on the question text), which made
 * the same question show its explanation after Previous and after a reload but not after a typed URL. The heading inputs now carry an explicitly named flag,
 * `directEntryResumesAttempt`, true only for a DIRECT ENTRY of this question whose load the selection service identifies as an existing-attempt load (this quiz's
 * validated progression record, no completed result: isExistingAttemptLoad). The model still reveals only a question the verdict says was answered correctly.
 */
const IDX = 0;
const QUESTION = 'Which of the following does TypeScript use to specify types?';
const RIGHT_TEXT = 'Colon';
const WRONG_TEXT = 'Arrow';
const EXPLANATION = 'Option 1 is correct because a colon separates the name from its type.';

interface Over {
  navType?: string;
  directEntry?: boolean;
  existingAttempt?: boolean | 'missing';
  phase?: 'resolved' | 'expired' | 'incomplete';
  correct?: boolean;
  selected?: string[];
  multi?: boolean;
  remaining?: number;
}

const originalNav = (performance as any).getEntriesByType; // jsdom has no getEntriesByType: assign and restore it, as the existing-attempt specs do
const setNav = (type: string): void => {
  (performance as any).getEntriesByType = () => [{ type }];
};
afterEach(() => {
  (performance as any).getEntriesByType = originalNav;
});

function deps(o: Over) {
  const question = { questionText: QUESTION, type: o.multi ? QuestionType.MultipleAnswer : QuestionType.SingleAnswer, options: [{}, {}, {}, {}] };
  const selected = o.selected ?? [RIGHT_TEXT];
  const selectedOptionService: any = { selectedOptionsMap: new Map([[IDX, selected.map((text) => ({ text, selected: true }))]]) };
  if (o.existingAttempt !== 'missing') selectedOptionService.isExistingAttemptLoad = jest.fn(() => o.existingAttempt === true);
  return {
    idx: IDX,
    resolutionState: { isMultiAnswerComplete: () => false },
    quizService: {
      quizId: 'typescript',
      getQuestionsInDisplayOrder: () => Object.assign([], { [IDX]: question, length: 1 }),
      questions: Object.assign([], { [IDX]: question, length: 1 }),
      isShuffleEnabled: () => false,
      shuffledQuestions: [],
      isMultiAnswerComplete: () => false
    },
    explanationTextService: { formattedExplanations: {}, fetByIndex: new Map<number, string>(), timeoutFetByIndex: new Map<number, string>(), fetBypassForQuestion: new Map<number, boolean>() },
    timerService: { expiredForQuestionIndexSig: () => -1, expiredOnArrivalSig: () => -1 },
    selectedOptionService,
    quizStateService: { hasUserInteracted: () => false, wasInteractedThisVisit: () => false },
    quizNavigationService: { isNavigatingToPreviousSig: () => false, directEntryIndexSig: () => (o.directEntry === false ? null : IDX) },
    quizQuestionManagerService: { getNumberOfCorrectAnswersText: () => '' },
    feedbackPolicyService: { feedbackMode: () => 'immediate' },
    questionVerdictService: {
      verdictFor: () => ({
        phase: o.phase ?? 'resolved',
        selectedOptionTexts: selected,
        selectedVerdicts: new Map(selected.map((t) => [t.toLowerCase(), o.correct !== false] as [string, boolean])),
        remainingCorrectCount: o.remaining ?? null,
        correctOptionTexts: [RIGHT_TEXT],
        explanation: EXPLANATION,
        isResolvedCorrect: o.correct === false ? false : true
      }),
      states: () => new Map()
    }
  } as any;
}

const heading = (o: Over): { inputs: any; html: string; fet: boolean } => {
  setNav(o.navType ?? 'navigate');
  const inputs = { ...buildHeadingInputs(deps(o))!, optionsReady: true };
  return { inputs, html: deriveHeadingHtml(inputs), fet: shouldShowFet(inputs) };
};

describe('heading inputs: direct entry within an attempt in progress (typed / pasted URL)', () => {
  it('1. THE BUG: a typed URL (navigate) to a correctly answered question of an attempt in progress shows its explanation, like Previous and reload', () => {
    const r = heading({ navType: 'navigate', existingAttempt: true });
    expect(r.inputs.directEntry).toBe(true);
    expect(r.inputs.directEntryResumesAttempt).toBe(true);
    expect(r.inputs.directEntryIsReload).toBe(false); // it is not a reload: the reload flag keeps its meaning
    expect(r.fet).toBe(true);
    expect(r.html).toBe(EXPLANATION);
  });

  it('2. history entry (back_forward) within an attempt in progress restores the same way', () => {
    expect(heading({ navType: 'back_forward', existingAttempt: true }).fet).toBe(true);
  });

  it('3. a fresh tab / another quiz / a cleared record / a completed attempt (the selection service says this is NOT an existing attempt) still opens on the question text', () => {
    const r = heading({ navType: 'navigate', existingAttempt: false });
    expect(r.inputs.directEntryResumesAttempt).toBe(false);
    expect(r.fet).toBe(false);
    expect(r.html).toBe(QUESTION);
  });

  it('4. it is asked only for a DIRECT entry of this question: an in-app revisit never sets the flag, and the service is not even consulted', () => {
    const d = deps({ directEntry: false, existingAttempt: true });
    setNav('navigate');
    const inputs = buildHeadingInputs(d)!;
    expect(inputs.directEntry).toBe(false);
    expect(inputs.directEntryResumesAttempt).toBe(false);
    expect(d.selectedOptionService.isExistingAttemptLoad).not.toHaveBeenCalled();
  });

  it('5. a reload is unchanged: the reload flag is set by the navigation type and the attempt check is not needed', () => {
    const r = heading({ navType: 'reload', existingAttempt: false });
    expect(r.inputs.directEntryIsReload).toBe(true);
    expect(r.inputs.directEntryResumesAttempt).toBe(false);
    expect(r.fet).toBe(true);
  });

  it('6. only a CORRECTLY answered question is restored: wrong single pick, partial multi-answer and a server-expired question open on the question text', () => {
    expect(heading({ existingAttempt: true, correct: false, selected: [WRONG_TEXT] }).fet).toBe(false);
    expect(heading({ existingAttempt: true, multi: true, phase: 'incomplete', remaining: 1 }).fet).toBe(false);
    expect(heading({ existingAttempt: true, phase: 'expired', correct: false, selected: [] }).inputs.verdictAnsweredCorrectly).toBeFalsy();
  });

  it('7. a selection service without the method (older callers) behaves as before: no flag, question text', () => {
    const r = heading({ existingAttempt: 'missing' });
    expect(r.inputs.directEntryResumesAttempt).toBe(false);
    expect(r.fet).toBe(false);
  });
});
