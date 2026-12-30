import { gsap } from 'gsap';

import { playLogoEntrance, LOGO_DURATION } from './logo-entrance';
import {
  addSloganToTimeline,
  claimSloganEntrance,
  resetSloganEntranceForTests,
  SLOGAN_DELAY_AFTER_LOGO,
  SLOGAN_EASE,
  SLOGAN_PENDING_CLASS,
  SLOGAN_RISE,
  SLOGAN_WORD_DURATION,
  SLOGAN_WORD_STEP,
  sloganTargets
} from './slogan-entrance';

/** The real markup of the slogan: coloured words and bullets, separated by spaces, inside the tagline paragraph. */
function buildTagline(): HTMLElement {
  const p = document.createElement('p');
  p.className = 'qd-brand__tagline';
  p.innerHTML =
    '<span class="tw tw--1">Learn</span> <span class="tw tw--dot">•</span> <span class="tw tw--2">Practice</span> ' +
    '<span class="tw tw--dot">•</span> <span class="tw tw--3">Assess</span> <span class="tw tw--dot">•</span> <span class="tw tw--4">Improve</span>';
  return p;
}

/** The logo tween and the word-group tweens (the decorative bar's custom-property tween is excluded). */
const wordTweens = (tl: gsap.core.Timeline) => tl.getChildren(false, true, false).filter((t) => (t.targets()[0] as HTMLElement).tagName !== 'P');

const words = (p: HTMLElement): string[][] => sloganTargets(p, () => undefined)!.groups.map((g) => g.map((e) => e.textContent ?? ''));

describe('slogan entrance: the agreed timing contract', () => {
  it('constants: starts 200 ms after the logo, a word every 500 ms, each 350 ms, gentle ease, a small rise', () => {
    expect([SLOGAN_DELAY_AFTER_LOGO, SLOGAN_WORD_STEP, SLOGAN_WORD_DURATION, SLOGAN_EASE, SLOGAN_RISE]).toEqual([0.2, 0.5, 0.35, 'power2.out', '0.4em']);
  });
});

describe('sloganTargets: one group per word, each bullet with the FOLLOWING word', () => {
  it('Learn | • Practice | • Assess | • Improve', () => {
    expect(words(buildTagline())).toEqual([['Learn'], ['•', 'Practice'], ['•', 'Assess'], ['•', 'Improve']]);
  });

  it('nothing to animate without words', () => {
    const p = document.createElement('p');
    expect(sloganTargets(p, () => undefined)).toBeNull();
  });
});

describe('claimSloganEntrance: once per page load, never under reduced motion', () => {
  beforeEach(() => resetSloganEntranceForTests());

  it('the first Quiz Selection render claims it; every later one (a route navigation) does not', () => {
    expect(claimSloganEntrance(false)).toBe(true);
    expect(claimSloganEntrance(false)).toBe(false);
    expect(claimSloganEntrance(false)).toBe(false);
  });

  it('prefers-reduced-motion never claims it (the slogan simply stays visible)', () => {
    expect(claimSloganEntrance(true)).toBe(false);
    expect(claimSloganEntrance(false)).toBe(true); // and did not use up the single play
  });
});

describe('the slogan inside the logo entrance timeline', () => {
  let img: HTMLElement;
  let tagline: HTMLElement;
  let host: HTMLElement;
  let done: jest.Mock;

  beforeEach(() => {
    img = document.createElement('img');
    host = document.createElement('div');
    host.className = SLOGAN_PENDING_CLASS;
    tagline = buildTagline();
    host.append(img, tagline);
    document.body.appendChild(host);
    done = jest.fn(() => host.classList.remove(SLOGAN_PENDING_CLASS));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    gsap.globalTimeline.clear();
    host.remove();
  });

  const run = (gsapNow = true) => {
    const timelineSpy = jest.spyOn(gsap, 'timeline');
    const stop = playLogoEntrance(
      img,
      Promise.resolve(gsap),
      () => false,
      gsapNow ? gsap : null,
      sloganTargets(tagline, done) ?? undefined
    );
    return { stop, timeline: () => timelineSpy.mock.results[0].value as gsap.core.Timeline };
  };

  it('ONE timeline: the logo tween at 0, then each group 1.05 s, 1.55 s, 2.05 s, 2.55 s (logo end + 200 ms, 500 ms apart), 350 ms each', () => {
    const { timeline } = run();
    const tweens = wordTweens(timeline());
    const starts = tweens.map((t) => Math.round(t.startTime() * 1000) / 1000);
    const durations = tweens.map((t) => Math.round(t.duration() * 1000) / 1000);
    const logoEnd = LOGO_DURATION;
    expect(starts).toEqual([0, logoEnd + 0.2, logoEnd + 0.7, logoEnd + 1.2, logoEnd + 1.7].map((n) => Math.round(n * 1000) / 1000));
    expect(durations).toEqual([LOGO_DURATION, 0.35, 0.35, 0.35, 0.35]);
  });

  it('each bullet is animated together with the following word', () => {
    const { timeline } = run();
    const targets = wordTweens(timeline())
      .slice(1)
      .map((t) => (t.targets() as HTMLElement[]).map((e) => e.textContent));
    expect(targets).toEqual([['Learn'], ['•', 'Practice'], ['•', 'Assess'], ['•', 'Improve']]);
  });

  it('creating the timeline writes NOTHING to the slogan (no display, no from-state): the first frame, which is also the logo\'s, does no extra layout work', () => {
    run();
    for (const w of Array.from(tagline.querySelectorAll<HTMLElement>('.tw'))) {
      expect(w.getAttribute('style') ?? '').toBe('');
    }
    expect(tagline.getAttribute('style') ?? '').toBe(''); // not even the bar's start value: the pending rule already shows it as 0
  });

  it('a group becomes inline-block (a transform needs it) only when ITS turn starts, and everything is back to inline at the end', () => {
    const { timeline } = run();
    const learn = tagline.querySelector<HTMLElement>('.tw--1')!;
    const practice = tagline.querySelector<HTMLElement>('.tw--2')!;
    const tl = timeline();
    tl.time(LOGO_DURATION + 0.2 + 0.01, false); // Learn has started, Practice has not
    expect(learn.style.display).toBe('inline-block');
    expect(practice.style.display).toBe('');
    tl.time(LOGO_DURATION + 0.2 + 0.5 + 0.01, false); // Practice (and its bullet) has started
    expect(practice.style.display).toBe('inline-block');
    tl.progress(1);
    expect(learn.style.display).toBe('');
    expect(practice.style.display).toBe('');
  });

  it('when the sequence ends: no inline opacity, transform or display is left on any word, the logo or the tagline, and it reports done exactly once', () => {
    const { timeline } = run();
    timeline().progress(1);
    for (const el of [img, tagline, ...Array.from(tagline.querySelectorAll<HTMLElement>('.tw'))]) {
      expect(el.getAttribute('style') ?? '').not.toMatch(/opacity|transform|matrix|display|--qd-bar/);
    }
    expect(done).toHaveBeenCalledTimes(1);
    expect(host.classList.contains(SLOGAN_PENDING_CLASS)).toBe(false);
  });

  it('GSAP could not be loaded: the pending state is released at once, nothing is hidden', async () => {
    playLogoEntrance(img, Promise.resolve(null), () => false, null, sloganTargets(tagline, done) ?? undefined);
    await Promise.resolve();
    await Promise.resolve();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('destroyed before GSAP arrives: nothing starts, the pending state is released', async () => {
    const stop = playLogoEntrance(img, Promise.resolve(gsap), () => false, null, sloganTargets(tagline, done) ?? undefined);
    stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(done).toHaveBeenCalledTimes(1);
    expect(img.getAttribute('style') ?? '').toBe('');
  });

  it('destroyed mid-sequence (a route change): the timeline is killed, every word is visible and clean, the pending state is released once', () => {
    const { stop, timeline } = run();
    const tl = timeline();
    tl.progress(0.5);
    stop();
    expect(gsap.globalTimeline.getChildren(false, false, true)).not.toContain(tl); // killed: detached, it can never tick again
    for (const el of Array.from(tagline.querySelectorAll<HTMLElement>('.tw'))) {
      expect(el.getAttribute('style') ?? '').toBe('');
    }
    expect(done).toHaveBeenCalledTimes(1);
    stop(); // a second cleanup is harmless
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('addSloganToTimeline starts at the given time, so the logo timeline owns the schedule', () => {
    const tl = gsap.timeline();
    addSloganToTimeline(gsap, tl, sloganTargets(tagline, done)!, 3);
    const starts = wordTweens(tl).filter((t) => t.targets().length > 1 || (t.targets()[0] as HTMLElement).classList?.contains('tw')).map((t) => Math.round(t.startTime() * 1000) / 1000);
    expect(starts).toEqual([3, 3.5, 4, 4.5]);
  });
});
