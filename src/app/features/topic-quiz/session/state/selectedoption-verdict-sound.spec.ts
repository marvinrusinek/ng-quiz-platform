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
import { SelectionVerdictCoordinator } from './selection-verdict.coordinator';

const RESOLVED = {
  phase: 'resolved',
  selectedVerdicts: new Map<string, boolean>([['alpha', true]])
};

function harness(currentIndex: number) {
  const svc = Object.create(SelectionVerdictCoordinator.prototype) as any;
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
    svc.playCues('quiz-a', 'Q1', clickedIndex, sameRun, true); // a live answer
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

describe('verdict cue origin — a restored or republished selection never sounds, a live one does', () => {
  function originHarness() {
    const svc = Object.create(SelectionVerdictCoordinator.prototype) as any;
    const played: string[] = [];
    const heard: string[] = [];
    svc.quizService = { quizId: 'quiz-a', currentQuestionIndex: 0 };
    svc.verdicts = {
      verdictFor: () => ({
        phase: 'resolved',
        selectedVerdicts: new Map<string, boolean>([
          ['alpha', true],
          ['beta', false]
        ])
      })
    };
    svc.sound = {
      playAuthorizedVerdict: jest.fn((key: string) => void played.push(key)),
      markVerdictHeard: jest.fn((key: string) => void heard.push(key))
    };
    return { svc, played, heard };
  }

  it('REPRODUCTION: a verdict for a restored (republished) selection is registered as heard and plays nothing', () => {
    const { svc, played, heard } = originHarness();

    svc.playCues('quiz-a', 'Q1', 0, () => true, false);

    expect(played).toEqual([]);
    expect(heard).toEqual(['quiz-a::q1::alpha', 'quiz-a::q1::beta']);
  });

  it('control: a verdict for a live user selection plays each judged option and registers nothing silently', () => {
    const { svc, played, heard } = originHarness();

    svc.playCues('quiz-a', 'Q1', 0, () => true, true);

    expect(played).toEqual(['quiz-a::q1::alpha', 'quiz-a::q1::beta']);
    expect(heard).toEqual([]);
  });

  it('an unknown (non-boolean) verdict is never registered or sounded either way', () => {
    const { svc, played, heard } = originHarness();
    svc.verdicts.verdictFor = () => ({ phase: 'resolved', selectedVerdicts: new Map<string, unknown>([['gamma', undefined]]) });

    svc.playCues('quiz-a', 'Q1', 0, () => true, false);
    svc.playCues('quiz-a', 'Q1', 0, () => true, true);

    expect(played).toEqual([]);
    expect(heard).toEqual([]);
  });

  describe('which publisher is audible', () => {
    function publishHarness() {
      const { signal } = jest.requireActual('@angular/core');
      const svc = Object.create(SelectedOptionService.prototype) as any;
      svc.uiSelectedTextsSig = signal(new Map());
      svc.verdictCoordinator = { submit: jest.fn() };
      return svc;
    }

    it('the click path (origin "user") submits an AUDIBLE selection', () => {
      const svc = publishHarness();
      svc.setUiSelectedTextsForQuestion(0, ['Alpha'], 'user');
      expect(svc.verdictCoordinator.submit).toHaveBeenCalledWith(0, new Set(['alpha']), true);
    });

    it('the change-detection sync (the restored selection after a refresh) submits a SILENT one', () => {
      const svc = publishHarness();
      svc.setUiSelectedTextsForQuestion(0, ['Alpha'], 'sync');
      expect(svc.verdictCoordinator.submit).toHaveBeenCalledWith(0, new Set(['alpha']), false);
    });

    it('a publisher that does not say where it comes from is silent (never a sound by default)', () => {
      const svc = publishHarness();
      svc.setUiSelectedTextsForQuestion(0, ['Alpha']);
      expect(svc.verdictCoordinator.submit).toHaveBeenCalledWith(0, new Set(['alpha']), false);
    });

    it('an unchanged republish after the live click stays a no-op (no second submission)', () => {
      const svc = publishHarness();
      svc.setUiSelectedTextsForQuestion(0, ['Alpha'], 'user');
      svc.setUiSelectedTextsForQuestion(0, ['Alpha'], 'sync');
      expect(svc.verdictCoordinator.submit).toHaveBeenCalledTimes(1);
    });
  });
});
