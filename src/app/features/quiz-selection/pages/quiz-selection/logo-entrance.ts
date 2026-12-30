import { addSloganToTimeline, finishSlogan, SLOGAN_DELAY_AFTER_LOGO, type SloganTargets } from './slogan-entrance';

type Gsap = typeof import('gsap').gsap;
type Tween = ReturnType<Gsap['fromTo']>;
type Timeline = ReturnType<Gsap['timeline']>;

export const LOGO_DURATION = 0.85; // 850 ms
export const LOGO_SCALE_FROM = 0.85;
/** A natural ease-out: it moves at once (the former power3.inOut barely moved for the first quarter of the time, then rushed: a stall followed by a pop), decelerates and lands softly. No overshoot. */
export const LOGO_EASE = 'power2.out';
/** When GSAP arrives after the logo was already painted, the entrance starts from this gentler state (a 3 px, 30 % step instead of 0.85 / 0) so there is no abrupt shrink or blink. */
export const LOGO_LATE_SCALE_FROM = 0.92;
export const LOGO_LATE_OPACITY_FROM = 0.7;
/** The logo is promoted to its own compositor layer while it animates, so it is rasterised once and composited each frame instead of being re-rasterised and resampled at every interim scale (which also ended in a visible re-raster at the last frame). */
const WILL_CHANGE = 'opacity, transform';
const CLEAR = 'opacity,transform,transformOrigin,willChange';

/**
 * TODO #21: the header logo's entrance (GSAP), replacing the former CSS `slideUp` on the logo wrapper. Plays once; the caller runs it in the component's first
 * render and calls the returned function on destroy.
 *
 * The animated element is the IMAGE inside the focusable logo wrapper (`.qd-brand__name`, tabindex -1), so the wrapper (the element Narrator moves focus onto, and
 * whose box is its rectangle) is never transformed, not even mid-animation. When the entrance ends nothing is left on the image (no opacity, no transform, not even
 * an identity matrix: see docs/accessibility/header-logo-slogan-theme-toggle-narrator.md).
 *
 * - GSAP is never waited for with the logo hidden. If GSAP is already here before the logo's first paint (`wasPainted()` is still false), the full entrance
 *   runs, from opacity 0 and scale 0.85 (the fade is LCP-safe: the logo is not an LCP candidate, the hero heading is, measured on desktop and phone), so there is
 *   no flash. If GSAP arrives after the logo was already painted, the same 850 ms ease runs from a much gentler start (scale 0.92, opacity 0.7: a 3 px, 30 % step, not
 *   0.85 / 0), because shrinking or blanking a logo that is already on screen would be an abrupt jump or a blink. `warmGsap()` makes that rare: main.ts starts the GSAP chunk loading at bootstrap when the page is Quiz
 *   Selection, in parallel with the app starting up and the route's data loading, and the component reads the loaded module synchronously (`gsapIfLoaded()`),
 *   so GSAP normally starts before the logo's first paint. Awaiting `import()` instead always settles after the first frame, even for a loaded chunk.
 * - If GSAP cannot be loaded (`null`) the logo is simply shown, as it always was.
 *
 * The optional `slogan` (the header tagline's words) rides the SAME timeline: the logo tween at 0, then each word group, starting `SLOGAN_DELAY_AFTER_LOGO` after the logo
 * tween ends (see slogan-entrance.ts). However the sequence ends (it completes, is cancelled, or GSAP never arrives) the slogan's pending state is released exactly once and
 * nothing is left on the words, so the slogan is never stuck hidden and nothing leaks.
 */
export function playLogoEntrance(
  img: HTMLElement,
  gsapPromise: Promise<Gsap | null>,
  wasPainted: () => boolean,
  gsapNow: Gsap | null = null,
  slogan?: SloganTargets
): () => void {
  let cancelled = false;
  let tween: Tween | null = null;
  let timeline: Timeline | null = null;
  let gsapRef: Gsap | null = null;
  let sloganEnded = false;

  const endSlogan = (): void => {
    if (!slogan || sloganEnded) return;
    sloganEnded = true;
    finishSlogan(gsapRef, slogan);
  };

  const start = (gsap: Gsap, late: boolean): void => {
    gsapRef = gsap;
    gsap.set(img, { willChange: WILL_CHANGE }); // before the first frame of the tween, so the layer exists from its first frame
    const from = { opacity: late ? LOGO_LATE_OPACITY_FROM : 0, scale: late ? LOGO_LATE_SCALE_FROM : LOGO_SCALE_FROM, transformOrigin: '50% 50%' };
    const to = {
      opacity: 1,
      scale: 1,
      duration: LOGO_DURATION,
      ease: LOGO_EASE,
      force3D: true, // a stable 3D transform for the whole tween (the default 'auto' switches back to a 2D matrix on the last frame, which is another re-raster)
      lazy: false, // write the starting state NOW, not on GSAP's next tick: no frame can show the logo at full size before the entrance starts
      clearProps: CLEAR
    };
    if (!slogan) {
      tween = gsap.fromTo(img, from, {
        ...to,
        onComplete: () => {
          tween = null;
        }
      });
      return;
    }
    const tl = gsap.timeline({
      onComplete: () => {
        timeline = null;
        endSlogan();
      }
    });
    tl.fromTo(img, from, to, 0);
    addSloganToTimeline(gsap, tl, slogan, LOGO_DURATION + SLOGAN_DELAY_AFTER_LOGO);
    timeline = tl;
  };

  if (gsapNow) {
    // GSAP is already loaded (warmGsap): start synchronously, before the browser can paint the logo, so it never shows at full size first
    start(gsapNow, false);
  } else {
    // awaiting import() always takes longer than a frame, so this path normally finds the logo already painted
    void gsapPromise.then((gsap) => {
      if (!gsap || cancelled) {
        endSlogan(); // GSAP never came (or the page is gone): the slogan is simply shown
        return;
      }
      gsapRef = gsap;
      start(gsap, wasPainted()); // already on screen: the gentle version, no abrupt shrink, no blink
    });
  }

  return () => {
    cancelled = true;
    tween?.kill();
    tween = null;
    timeline?.kill();
    timeline = null;
    if (gsapRef) gsapRef.set(img, { clearProps: CLEAR });
    endSlogan();
  };
}

/**
 * Starts fetching the lazy GSAP chunk (a no-op under prefers-reduced-motion) so it is in the module cache by the time the header renders. Called from main.ts
 * only when the page being opened is Quiz Selection, so no other page pays for it. The component's own
 * `import('gsap')` then resolves at once, before the logo's first paint.
 */
export function warmGsap(): void {
  if (typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  void import('gsap')
    .then((m) => {
      loaded = m.gsap;
    })
    .catch(() => undefined);
}

let loaded: Gsap | null = null;

/** GSAP if the early fetch has finished, else null (read synchronously: awaiting `import()` is too slow to beat the first paint). */
export function gsapIfLoaded(): Gsap | null {
  return loaded;
}

/** True when `pathname` is the Quiz Selection page (`/`, `/quiz` or `/select`, relative to the app's base path). */
export function isQuizSelectionPath(pathname: string, basePath: string): boolean {
  const base = basePath.endsWith('/') ? basePath : basePath + '/';
  const relative = pathname + '/' === base ? '/' : pathname.startsWith(base) ? '/' + pathname.slice(base.length) : pathname;
  return /^\/(quiz|select)?\/?$/.test(relative);
}
