import { expect, type Page } from '@playwright/test';

/**
 * The answer-outcome / navigation-arrival announcer speaks through ONE of two channels, chosen by the browser:
 *
 *  - `ariaNotify`  : a browser that has `document.ariaNotify` (Chromium 149 in CI does) receives the composed message through it, and the
 *                    visually-hidden `role="status"` live region stays EMPTY (nothing is spoken twice, no leftover reading stop).
 *  - `live-region` : a browser without it gets the clear-then-restore write into the live region (100 ms real gap).
 *
 * The announcer specs run every announcement scenario through BOTH channels, so neither contract can regress unnoticed: the ariaNotify mode
 * records the real messages (and asserts the live region stays empty); the live-region mode removes `ariaNotify` so the fallback is exercised.
 */
export type AnnouncerMode = 'ariaNotify' | 'live-region';
export const ANNOUNCER_MODES: readonly AnnouncerMode[] = ['ariaNotify', 'live-region'];
export const ANNOUNCER_SELECTOR = '.visually-hidden[role="status"]';

let currentMode: AnnouncerMode = 'ariaNotify';

/** Installs the channel for this page BEFORE the app loads. Call from `beforeEach`. */
export async function useAnnouncerMode(page: Page, mode: AnnouncerMode): Promise<void> {
  currentMode = mode;
  await page.addInitScript((m) => {
    const w = window as unknown as { __ariaLog: string[] };
    w.__ariaLog = [];
    try {
      delete (Document.prototype as unknown as { ariaNotify?: unknown }).ariaNotify;
    } catch {
      /* not configurable: the own-property override below still wins */
    }
    if (m === 'ariaNotify') {
      Object.defineProperty(document, 'ariaNotify', {
        configurable: true,
        value: (message: string) => {
          w.__ariaLog.push(String(message));
        }
      });
    } else {
      Object.defineProperty(document, 'ariaNotify', { configurable: true, value: undefined });
    }
  }, mode);
}

export const announcerMode = (): AnnouncerMode => currentMode;

const messages = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __ariaLog: string[] }).__ariaLog.slice());
const region = async (page: Page): Promise<string> => ((await page.locator(ANNOUNCER_SELECTOR).textContent()) ?? '').trim();

/** What the announcer currently carries: the latest ariaNotify message (and the live region must be empty), or the live-region text. */
export async function announcerText(page: Page): Promise<string> {
  if (currentMode === 'live-region') return region(page);
  expect(await region(page), 'with ariaNotify the live region stays empty').toBe('');
  const all = await messages(page);
  return (all[all.length - 1] ?? '').trim();
}

let markCount = 0;
/** Remembers how many announcements exist now, so a later read can ask "anything NEW since here?". */
export async function announcerMark(page: Page): Promise<void> {
  markCount = currentMode === 'ariaNotify' ? (await messages(page)).length : 0;
}

/** The announcement made since `announcerMark` ('' when none): the newest ariaNotify message after the mark, or the live-region text. */
export async function announcerSinceMark(page: Page): Promise<string> {
  if (currentMode === 'live-region') return region(page);
  expect(await region(page), 'with ariaNotify the live region stays empty').toBe('');
  const fresh = (await messages(page)).slice(markCount);
  return (fresh[fresh.length - 1] ?? '').trim();
}

/** How many announcements were made so far (ariaNotify calls; always 0 in live-region mode, where the writes are DOM mutations). */
export async function announcerCount(page: Page): Promise<number> {
  return currentMode === 'ariaNotify' ? (await messages(page)).length : 0;
}

/** Every announcement made so far (ariaNotify mode only; empty in live-region mode). */
export async function announcerMessages(page: Page): Promise<string[]> {
  return currentMode === 'ariaNotify' ? messages(page) : [];
}
