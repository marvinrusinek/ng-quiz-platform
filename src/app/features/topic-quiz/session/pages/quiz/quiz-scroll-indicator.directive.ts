import { AfterViewInit, DestroyRef, Directive, inject } from '@angular/core';

const INFO_ICON_COLOR = '#1e90ff';

/**
 * The floating "scroll down" arrow shown while the quiz card extends more than 80px below the viewport.
 *
 * It owns everything about the arrow: it listens to window scroll and resize, re-checks once shortly after the view is ready, creates the
 * element on `document.body` (the same inline-styled `div` as before), removes it when it is no longer needed, and removes it when the host is
 * destroyed. Applied to QuizComponent as a host directive, so the component itself knows nothing about it.
 */
@Directive({
  selector: '[aqpQuizScrollIndicator]',
  host: {
    '(window:scroll)': 'check()',
    '(window:resize)': 'check()'
  }
})
export class QuizScrollIndicatorDirective implements AfterViewInit {
  private indicator: HTMLElement | null = null;
  private pendingCheck: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      // A check still pending when the host is destroyed must not create an arrow that nothing would ever remove.
      if (this.pendingCheck !== null) clearTimeout(this.pendingCheck);
      this.pendingCheck = null;
      this.remove();
    });
  }

  ngAfterViewInit(): void {
    this.pendingCheck = setTimeout(() => {
      this.pendingCheck = null;
      this.check();
    }, 500);
  }

  check(): void {
    const quizCard = document.querySelector('.quiz-card');
    if (!quizCard) {
      this.remove();
      return;
    }
    const cardRect = quizCard.getBoundingClientRect();
    const shouldShow = cardRect.bottom - window.innerHeight > 80;
    if (shouldShow && !this.indicator) {
      this.create();
    } else if (!shouldShow && this.indicator) {
      this.remove();
    }
  }

  private create(): void {
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;bottom:20px;left:0;right:0;margin:0 auto;z-index:9999;width:48px;height:48px;border-radius:50%;background:rgba(255,255,255,0.95);box-shadow:0 4px 12px rgba(0,0,0,0.25);display:flex;justify-content:center;align-items:center;cursor:pointer;animation:scrollBounce 2s infinite;';
    // Built with DOM APIs rather than innerHTML (a Trusted Types policy rejects raw innerHTML writes); the markup is a fixed literal.
    const icon = document.createElement('i');
    icon.className = 'material-icons';
    icon.style.fontSize = '32px';
    icon.style.color = INFO_ICON_COLOR;
    icon.textContent = 'keyboard_arrow_down';
    el.appendChild(icon);
    el.addEventListener('click', () => this.scrollToBottom());
    document.body.appendChild(el);
    this.indicator = el;
  }

  private remove(): void {
    if (this.indicator) {
      this.indicator.remove();
      this.indicator = null;
    }
  }

  private scrollToBottom(): void {
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: 'smooth'
    });
  }
}
