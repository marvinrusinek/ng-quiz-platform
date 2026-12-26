import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { QuizScrollIndicatorDirective } from './quiz-scroll-indicator.directive';

@Component({
  selector: 'aqp-host',
  template: '',
  hostDirectives: [QuizScrollIndicatorDirective]
})
class HostComponent {}

/**
 * The floating "scroll down" arrow: shown while the quiz card extends more than 80px below the viewport, created on document.body, removed when
 * no longer needed and when the host is destroyed. It must own its listeners and its one delayed check.
 */
describe('QuizScrollIndicatorDirective', () => {
  let fixture: ComponentFixture<HostComponent>;
  let card: HTMLElement;
  let cardBottom: number;

  // jsdom drops the unsupported `animation` declaration, so the arrow is found by its icon rather than by its full inline style.
  const indicators = (): HTMLElement[] =>
    Array.from(document.body.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el.firstElementChild?.textContent === 'keyboard_arrow_down'
    );
  const indicator = (): HTMLElement | null => indicators()[0] ?? null;

  beforeEach(() => {
    jest.useFakeTimers();
    cardBottom = 2000;
    card = document.createElement('div');
    card.className = 'quiz-card';
    card.getBoundingClientRect = () => ({ bottom: cardBottom }) as DOMRect;
    document.body.appendChild(card);
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    TestBed.configureTestingModule({ imports: [HostComponent] });
    fixture = TestBed.createComponent(HostComponent);
  });

  afterEach(() => {
    fixture.destroy();
    card.remove();
    indicators().forEach((el) => el.remove());
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('shows the arrow after the first delayed check when the card extends more than 80px below the viewport', () => {
    fixture.detectChanges(); // ngAfterViewInit schedules the check
    expect(indicator()).toBeNull();
    jest.advanceTimersByTime(500);

    const el = indicator();
    expect(el).not.toBeNull();
    expect(el!.querySelector('i.material-icons')!.textContent).toBe('keyboard_arrow_down');
  });

  it('follows window scroll and resize: appears when the card is far below, disappears when it is near', () => {
    fixture.detectChanges();
    jest.advanceTimersByTime(500);
    expect(indicator()).not.toBeNull();

    cardBottom = 850; // only 50px below the fold
    window.dispatchEvent(new Event('scroll'));
    expect(indicator()).toBeNull();

    cardBottom = 1500;
    window.dispatchEvent(new Event('resize'));
    expect(indicator()).not.toBeNull();
  });

  it('never creates a second arrow, and removes it when there is no quiz card', () => {
    fixture.detectChanges();
    jest.advanceTimersByTime(500);
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('scroll'));
    expect(indicators()).toHaveLength(1);

    card.remove();
    window.dispatchEvent(new Event('scroll'));
    expect(indicator()).toBeNull();
  });

  it('clicking the arrow scrolls smoothly to the bottom of the page', () => {
    const scrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    fixture.detectChanges();
    jest.advanceTimersByTime(500);

    indicator()!.click();

    expect(scrollTo).toHaveBeenCalledWith({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  });

  it('destroying the host removes the arrow and stops listening to the window', () => {
    fixture.detectChanges();
    jest.advanceTimersByTime(500);
    expect(indicator()).not.toBeNull();

    fixture.destroy();
    expect(indicator()).toBeNull();

    window.dispatchEvent(new Event('scroll'));
    expect(indicator()).toBeNull();
  });

  it('a delayed check still pending when the host is destroyed never creates an arrow nothing would remove', () => {
    fixture.detectChanges(); // check scheduled for 500ms
    fixture.destroy();
    jest.advanceTimersByTime(1000);

    expect(indicator()).toBeNull();
  });
});
