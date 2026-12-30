import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * ONE AUDIBLE CUE PER LIVE ANSWER: there is exactly one path to the correct / incorrect cue, the verdict-arrival path.
 *
 * A second, click-time path used to exist (`qqc-timer-effect.stopTimerIfAllCorrectSelected` played `correct` when the client's own options showed every correct option
 * selected, and `SoundService.playOnceForOption` read `option.correct`). Both depended on the client holding the answer key, so they were silent in the API app, but a build
 * that still shipped a key would have sounded each answer twice. They are removed; this pins that no second path comes back.
 *
 * The timer is stopped by the verdict, not by that path: see option-interaction-timer-stop.spec.ts, timer-stop-authority.spec.ts and e2e/timer-stop-on-correct.spec.ts.
 */
const ROOT = join(__dirname, '..', '..', '..', '..', '..'); // src/app

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.spec.ts')) out.push(p);
  }
  return out;
}
const files = sources(ROOT).map((p) => ({ rel: relative(ROOT, p).replace(/\\/g, '/'), text: readFileSync(p, 'utf8') }));
const where = (re: RegExp): string[] => files.filter((f) => re.test(f.text)).map((f) => f.rel);

describe('there is a single path to the answer cue', () => {
  it('no click-time cue exists any more (legacy stopTimerIfAllCorrectSelected / playOnceForOption)', () => {
    expect(where(/stopTimerIfAllCorrectSelected/)).toEqual([]);
    expect(where(/playOnceForOption/)).toEqual([]);
  });

  it('nothing plays a cue by name: SoundPlayerService.play is not called outside the player itself', () => {
    const callers = where(/\b(?:sound|soundPlayer|soundService)\??\.play\(/).filter((f) => !f.endsWith('sound/sound-player.service.ts') && !f.endsWith('sound/sound.service.ts'));
    expect(callers).toEqual([]);
  });

  it('the verdict cue is sounded from the selection-verdict coordinator only', () => {
    const callers = where(/\.playAuthorizedVerdict\(/).filter((f) => !f.endsWith('sound/sound-player.service.ts') && !f.endsWith('sound/sound.service.ts'));
    expect(callers).toEqual(['features/topic-quiz/session/state/selection-verdict.coordinator.ts']);
  });

  it('the question timer effect no longer plays sounds', () => {
    const text = files.find((f) => f.rel.endsWith('services/qqc/qqc-timer-effect.service.ts'))!.text;
    expect(text).not.toMatch(/SoundPlayerService/);
  });
});
