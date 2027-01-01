import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  computed,
  inject,
  input,
  signal
} from '@angular/core';

import { swallow } from '@shared/utils/error-logging';

/**
 * A subtle floating scroll cue pinned to the bottom-centre of the screen. Shown
 * only while the page is scrollable; it points DOWN when there is more content
 * below and flips to UP once the bottom is reached, so it doubles as a "back to
 * top" control.
 *
 * Two modes (`mode` input):
 *  - 'elevator' (default): described below; every page but Quiz Selection.
 *  - 'jump': Quiz Selection. Chevron down in the upper half of the page,
 *    chevron up in the lower half; down jumps to the bottom, up jumps to the top.
 *
 * Mirrors the Interview Results scroll cue. Behaves like an elevator: each click
 * pages ~a screenful in the current direction. The direction flips at the
 * extremes (bottom → up, top → down) and PERSISTS in between, so repeated clicks
 * keep travelling the same way instead of reversing after one press.
 *  - real <button> (keyboard-activable), direction-aware aria-label + title
 *  - a gentle idle bounce nudges down until the user scrolls or clicks, then
 *    stops (also disabled under prefers-reduced-motion, in the SCSS)
 *  - native smooth scrolling only — no library
 */
@Component({
  selector: 'aqp-scroll-down-indicator',
  standalone: true,
  template: `
    @if (visible()) {
      <button
        type="button"
        class="scroll-indicator"
        [class.scroll-indicator--up]="direction() === 'up'"
        [class.scroll-indicator--bounce]="!hasInteracted()"
        (click)="onClick()"
        [attr.aria-label]="ariaLabel()"
        [attr.title]="title()"
      >
        <i
          class="material-icons"
          aria-hidden="true"
        >
          {{ direction() === 'up' ? 'keyboard_arrow_up' : 'keyboard_arrow_down' }}
        </i>
      </button>
    }
  `,
  styleUrls: ['./scroll-down-indicator.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ScrollDownIndicatorComponent implements OnInit {
  // Shown only when the page can actually scroll.
  private readonly destroyRef = inject(DestroyRef);

  /** 'elevator' pages a screenful per click; 'jump' goes to the extremes. */
  readonly mode = input<'elevator' | 'jump'>('elevator');

  readonly visible = signal(false);
  // Travel direction. Flips at the extremes, persists in between.
  readonly direction = signal<'down' | 'up'>('down');
  // Idle bounce runs until the first user scroll or click.
  readonly hasInteracted = signal(false);

  // Bound via [attr.] (dynamic), so labels use $localize rather than template i18n.
  readonly downAria = $localize`Scroll down`;
  readonly upAria = $localize`Scroll back to top`;
  readonly downTitle = $localize`Scroll down`;
  readonly upTitle = $localize`Back to top`;
  private readonly jumpDownAria = $localize`Scroll to bottom`;
  private readonly jumpDownTitle = $localize`Scroll to bottom`;

  readonly ariaLabel = computed(() => {
    if (this.direction() === 'up') return this.upAria;
    return this.mode() === 'jump' ? this.jumpDownAria : this.downAria;
  });
  readonly title = computed(() => {
    if (this.direction() === 'up') return this.upTitle;
    return this.mode() === 'jump' ? this.jumpDownTitle : this.downTitle;
  });

  private resizeObserver?: ResizeObserver;

  /**
   * Real scrolling does not come through onWindowScroll (below) any more: a passive listener coalesces the events to one update per frame, and that update
   * re-reads the document height (a forced style recalculation while GSAP tweens are writing styles) only occasionally. The height changes that matter are
   * reported by the ResizeObserver on the document element, by resize, and by the timer in ngOnInit, which all still call recompute().
   */
  private scrollable = 0;
  private measuredAt = -Infinity;
  private frame = 0;
  /** Read in the scroll event itself (the frame has just been rendered, so it is free); reading it later, after GSAP has written styles, forces a style recalculation. */
  private scrollY = 0;
  private readonly onScrollEvent = (): void => {
    this.scrollY = window.scrollY;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.onScrollFrame();
    });
  };

  ngOnInit(): void {
    // Defer the first measure so fonts/images have laid out.
    setTimeout(() => this.recompute(), 300);

    // …but a single deferred measure is not enough. Pages like Interview Results
    // GROW after that first check as their async sections arrive (Performance
    // Trends, Readiness, Certificate status, Review Answers). If the page was
    // still short at 300ms the chevron hid and — with no scroll or resize to
    // react to — never came back, leaving a long page with no elevator control.
    // Watch the document for size changes so the cue appears as soon as the page
    // actually becomes scrollable.
    try {
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => this.recompute());
        this.resizeObserver.observe(document.documentElement);
      }
    } catch (err: unknown) {
      // Non-fatal: without the observer the indicator simply keeps its previous
      // scroll/resize-driven behaviour.
      swallow('scroll-down-indicator#resizeObserver', err);
    }
    window.addEventListener('scroll', this.onScrollEvent, { passive: true });
    this.destroyRef.onDestroy(() => {
      this.resizeObserver?.disconnect();
      window.removeEventListener('scroll', this.onScrollEvent);
      if (this.frame) cancelAnimationFrame(this.frame);
    });
  }

  // One frame's worth of scrolling: the same result as onWindowScroll(), with the document height re-read at most every half second (or when the
  // position passes the last known extent).
  private onScrollFrame(): void {
    if (!this.hasInteracted()) this.hasInteracted.set(true);
    if (performance.now() - this.measuredAt > 500 || this.scrollY > this.scrollable) {
      this.recompute(this.scrollY);
      return;
    }
    this.updateDirection(this.scrollY);
  }

  // A genuine user scroll ends the idle bounce and updates direction (the full, immediate form; real scroll events use onScrollFrame).
  onWindowScroll(): void {
    if (!this.hasInteracted()) this.hasInteracted.set(true);
    this.recompute();
  }

  // Resize changes what's scrollable but is not a user "interaction".
  @HostListener('window:resize')
  onWindowResize(): void {
    this.recompute();
  }

  private recompute(scrollY = window.scrollY): void {
    const doc = document.documentElement;
    const scrollable = doc.scrollHeight - window.innerHeight;
    this.scrollable = scrollable;
    this.measuredAt = performance.now();
    this.visible.set(scrollable > 20); // hide entirely on non-scrolling pages
    this.updateDirection(scrollY);
  }

  private updateDirection(scrollY: number): void {
    const scrollable = this.scrollable;
    if (this.mode() === 'jump') {
      // Position-based: upper half points down, lower half points up.
      this.direction.set(scrollY >= scrollable / 2 ? 'up' : 'down');
      return;
    }

    // 4px slack for sub-pixel rounding. Only the extremes change direction; in
    // between we keep the current one so repeated clicks travel the same way.
    if (scrollY >= scrollable - 4) this.direction.set('up');
    else if (scrollY <= 4) this.direction.set('down');
  }

  onClick(): void {
    this.hasInteracted.set(true);

    if (this.mode() === 'jump') {
      const doc = document.documentElement;
      const bottom = Math.max(0, doc.scrollHeight - window.innerHeight);
      window.scrollTo({
        top: this.direction() === 'up' ? 0 : bottom,
        left: 0,
        behavior: this.prefersReducedMotion() ? 'auto' : 'smooth'
      });
      return;
    }

    const step = Math.round(window.innerHeight * 0.85);
    const top = this.direction() === 'up' ? -step : step;
    window.scrollBy({ top, left: 0, behavior: 'smooth' });
  }

  // Jump mode honours the user's reduced-motion setting (instant, not smooth).
  private prefersReducedMotion(): boolean {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  }
}
