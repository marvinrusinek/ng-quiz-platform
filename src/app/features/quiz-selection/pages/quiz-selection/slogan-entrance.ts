type Gsap = typeof import('gsap').gsap;
type Timeline = ReturnType<Gsap['timeline']>;

/** The slogan starts this long after the logo entrance has finished. */
export const SLOGAN_DELAY_AFTER_LOGO = 0.2; // 200 ms
/** Each successive word starts this long after the previous one. */
export const SLOGAN_WORD_STEP = 0.5; // 500 ms
/** Each word fades in and rises over this long. */
export const SLOGAN_WORD_DURATION = 0.35; // 350 ms
export const SLOGAN_EASE = 'power2.out'; // decelerates into place: gentle, no overshoot
/** The same small rise the whole-slogan CSS entrance used (`qd-word-in`). */
export const SLOGAN_RISE = '0.4em';
/**
 * Set on the component's host element, imperatively, from the component's first moment (so the very first paint already has the words hidden: no flash, no blink if GSAP
 * arrives late). Removed, imperatively and in the same task as the words' inline styles are cleared, when the sequence ends, is cancelled, or cannot run.
 */
export const SLOGAN_PENDING_CLASS = 'qd-slogan-pending';
/** Safety net: if nothing has released the pending state by now (GSAP never arrived, the sequence stalled), the slogan is shown. */
export const SLOGAN_SAFETY_MS = 5000;
/** Drives the opacity of the decorative bar before the slogan (a pseudo-element, so GSAP tweens this custom property instead). */
const BAR_VAR = '--qd-bar-o';
const WORD_PROPS = 'opacity,transform,display';

let claimed = false;

/**
 * The slogan animates ONCE per page load: the first Quiz Selection render claims it, a later render of the same page (a route navigation back to it) does not. Never under
 * prefers-reduced-motion (and that does not use up the single play).
 */
export function claimSloganEntrance(reduceMotion: boolean): boolean {
  if (reduceMotion || claimed) return false;
  claimed = true;
  return true;
}

export function resetSloganEntranceForTests(): void {
  claimed = false;
}

export interface SloganTargets {
  tagline: HTMLElement;
  /** One group per word; a bullet is in the group of the word that FOLLOWS it. */
  groups: HTMLElement[][];
  /** Releases the pending state (removes `SLOGAN_PENDING_CLASS`). Called exactly once however the sequence ends. */
  onDone: () => void;
}

export function sloganTargets(tagline: HTMLElement, onDone: () => void): SloganTargets | null {
  const groups: HTMLElement[][] = [];
  let bullets: HTMLElement[] = [];
  for (const el of Array.from(tagline.querySelectorAll<HTMLElement>('.tw'))) {
    if (el.classList.contains('tw--dot')) {
      bullets.push(el);
      continue;
    }
    groups.push([...bullets, el]);
    bullets = [];
  }
  return groups.length ? { tagline, groups, onDone } : null;
}

/**
 * Adds the word-by-word reveal to an existing timeline, starting at `startAt` seconds. A transform does not apply to an inline box, so the words are inline-block while the
 * sequence runs (the same width, the same baseline: the slogan does not move) and `finishSlogan` puts them back. Nothing is hidden here: the words are hidden by
 * `SLOGAN_PENDING_CLASS` from the first paint; the tweens only reveal them.
 */
export function addSloganToTimeline(gsap: Gsap, tl: Timeline, slogan: SloganTargets, startAt: number): void {
  // Nothing is written when the timeline is built (`immediateRender: false`; the pending class already shows the words and the bar at 0): the first frame, which is the
  // logo's too, does no extra style or layout work. A group becomes inline-block only when ITS turn starts, so the DOM writes are spread over the sequence.
  slogan.groups.forEach((group, i) => {
    const at = startAt + i * SLOGAN_WORD_STEP;
    tl.fromTo(
      group,
      { opacity: 0, y: SLOGAN_RISE },
      {
        opacity: 1,
        y: 0,
        duration: SLOGAN_WORD_DURATION,
        ease: SLOGAN_EASE,
        immediateRender: false,
        onStart: () => {
          for (const el of group) el.style.display = 'inline-block';
        }
      },
      at
    );
    if (i === 0) {
      tl.fromTo(slogan.tagline, { [BAR_VAR]: 0 }, { [BAR_VAR]: 1, duration: SLOGAN_WORD_DURATION, ease: SLOGAN_EASE, immediateRender: false }, at);
    }
  });
}

/** Leaves nothing behind (no inline opacity, transform, display or custom property) and releases the pending state, in the same task. */
export function finishSlogan(gsap: Gsap | null, slogan: SloganTargets): void {
  if (gsap) {
    gsap.set(slogan.groups.flat(), { clearProps: WORD_PROPS });
    gsap.set(slogan.tagline, { clearProps: BAR_VAR });
  }
  slogan.onDone();
}
