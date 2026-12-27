/**
 * Reproduction + guard for the "correct sound on an unanswered Q2" defect (late verdict).
 *
 * The verdict for a click arrives asynchronously (/check). The cue for it must belong to the question that was ANSWERED
 * (and to the run it was answered in), not to whichever question is on screen when the response lands.
 *
 * Before the fix `playAuthorizedSelectionSounds` captured `currentQuestionIndex` at ARRIVAL, so a verdict for Q1 that
 * arrived after the user pressed Next looked "still current" and played on Q2.
 */
import { SelectedOptionService } from './selectedoption.service';

const RESOLVED = {
  phase: 'resolved',
  selectedVerdicts: new Map<string, boolean>([['alpha', true]])
};

function harness(currentIndex: number) {
  const svc = Object.create(SelectedOptionService.prototype) as any;
  const played: string[] = [];
  svc.quizService = { quizId: 'quiz-a', currentQuestionIndex: currentIndex };
  svc.verdicts = { verdictFor: () => RESOLVED };
  svc.sound = {
    // Mirrors SoundPlayerService: the cue plays only if the caller's `stillCurrent` still holds when it runs.
    playAuthorizedVerdict: jest.fn((key: string, _ok: boolean, stillCurrent?: () => boolean) => {
      if (!stillCurrent || stillCurrent()) played.push(key);
    })
  };
  const arrive = (clickedIndex: number, sameRun: () => boolean = () => true) =>
    svc.playAuthorizedSelectionSounds('quiz-a', 'Q1', clickedIndex, sameRun);
  return { svc, played, arrive };
}

describe('verdict cue ownership — the cue belongs to the answered question and run', () => {
  it('REPRODUCTION: a verdict for Q1 that arrives after the user moved to Q2 does NOT play on Q2', () => {
    const { svc, played, arrive } = harness(0);
    svc.quizService.currentQuestionIndex = 1; // the user pressed Next before /check answered

    arrive(0);

    expect(played).toEqual([]);
  });

  it('control: the verdict arrives while the answered question is still on screen -> it plays once', () => {
    const { played, arrive } = harness(0);

    arrive(0);

    expect(played).toEqual(['quiz-a::q1::alpha']);
  });

  it('a verdict for an earlier question that arrives while the user is back on THAT question still plays (Previous)', () => {
    const { svc, played, arrive } = harness(0);
    svc.quizService.currentQuestionIndex = 1;
    svc.quizService.currentQuestionIndex = 0; // went forward and came back

    arrive(0);

    expect(played).toEqual(['quiz-a::q1::alpha']);
  });

  it('a verdict for a quiz that is no longer the open one never plays, even on the same index', () => {
    const { svc, played, arrive } = harness(0);
    svc.quizService.quizId = 'quiz-b';

    arrive(0);

    expect(played).toEqual([]);
  });

  it('a verdict that arrives after a Restart (a different run) never plays, even on the same index', () => {
    const { played, arrive } = harness(0);

    arrive(0, () => false); // the run captured at submit time is no longer the current one

    expect(played).toEqual([]);
  });
});
