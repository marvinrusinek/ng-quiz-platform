import { test, expect, type Page } from '@playwright/test';
import { HEADING, NEXT_BTN, correctRowsForHeading, diQuiz, startQuizViaUi, waitForQuestionReady } from './helpers';

/**
 * A page refresh (or a typed URL) must continue a question's ORIGINAL 30 second deadline, not hand out a new one. The signed question receipt and its deadline are kept in
 * this tab's session storage for the active attempt. Before, an unanswered or partly answered question came back at 0:30 after a refresh.
 * The server stays the authority on expiry; this only restores continuity during normal use (it does not stop a deliberate new receipt).
 */
const TIMER = '.scoreboard-timer .scoreboard';

/** The seconds left on the timer (m:ss). */
async function remaining(page: Page): Promise<number> {
  const text = (await page.locator(TIMER).first().innerText()).replace(/\s+/g, ' ');
  const m = /(\d+):(\d{2})/.exec(text);
  if (!m) throw new Error('no timer in: ' + text);
  return Number(m[1]) * 60 + Number(m[2]);
}

async function reloadQuestion(page: Page, url?: string): Promise<void> {
  if (url) await page.goto(url);
  else await page.reload();
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  await expect(page.locator(TIMER).first()).toContainText(/\d+:\d{2}/);
}

/** The score on screen (e.g. 1/10), read on its own: the scoreboard area also holds the timer, which changes every second. */
async function score(page: Page): Promise<string> {
  const text = await page.locator('body').innerText();
  return /Score\D*(\d+\s*\/\s*\d+)/i.exec(text)?.[1] ?? text.slice(0, 80);
}

/** Goes to the multi-answer question 2 of the fixture quiz and returns its two correct rows. */
async function toMultiAnswer(page: Page): Promise<number[]> {
  await startQuizViaUi(page, 'fixture-gadgets', /fixture gadgets/i);
  const rows = page.locator('.option-row');
  await rows.first().waitFor({ state: 'visible', timeout: 20_000 });
  await rows.nth(0).click();
  await page.locator(NEXT_BTN).click();
  await expect(page).toHaveURL(/\/2$/);
  const { heading } = await waitForQuestionReady(page, diQuiz, 2);
  return correctRowsForHeading(rows, diQuiz, heading);
}

test('unanswered question: a refresh continues the original deadline (no new 30 seconds)', async ({ page }) => {
  await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i);
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(7000); // real time must pass: the deadline is wall-clock
  const before = await remaining(page);
  expect(before, 'about 7 seconds are gone').toBeLessThanOrEqual(24);
  await reloadQuestion(page);
  expect(await remaining(page), 'after the refresh the timer continues from the original deadline').toBeLessThanOrEqual(before);
  await reloadQuestion(page);
  expect(await remaining(page), 'and after a second refresh').toBeLessThanOrEqual(before);
});

test('partly answered multi-answer question: refresh keeps the deadline, the pick and the guidance; completing it afterwards still resolves', async ({ page }) => {
  const corrects = await toMultiAnswer(page);
  const rows = page.locator('.option-row');
  await page.waitForTimeout(6000);
  await rows.nth(corrects[0]).click(); // only ONE of the two correct options
  await expect(rows.nth(corrects[0])).toHaveClass(/correct-option/);
  const before = await remaining(page);
  const scoreBefore = await score(page);
  const sounds: string[] = [];
  page.on('request', (r) => {
    if (/\.(mp3|ogg|wav)(\?|$)/.test(r.url())) sounds.push(r.url());
  });
  await reloadQuestion(page);
  expect(await remaining(page), 'partial pick: the timer continues, it does not reset').toBeLessThanOrEqual(before);
  await expect(rows.nth(corrects[0]), 'the partial pick is restored').toHaveClass(/correct-option/);
  expect(await score(page), 'the score is not credited early').toBe(scoreBefore);
  await expect(page.locator(HEADING).first()).not.toHaveText(/correct because/i);
  expect(sounds, 'no sound is replayed by the restore').toEqual([]);

  // completing the restored partial answer still works and resolves the question
  await rows.nth(corrects[1]).click();
  await expect(page.locator(HEADING).first()).toHaveText(/correct because/i, { timeout: 20_000 });
  await expect(page.locator(NEXT_BTN)).toBeEnabled();
});

test('a typed URL (direct navigation) also continues the original deadline', async ({ page }) => {
  const corrects = await toMultiAnswer(page);
  await page.waitForTimeout(6000);
  await page.locator('.option-row').nth(corrects[0]).click();
  const before = await remaining(page);
  await reloadQuestion(page, page.url());
  expect(await remaining(page)).toBeLessThanOrEqual(before);
});

test('background-tab recovery: the deadline is wall-clock, so time away counts', async ({ page }) => {
  await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i);
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  const other = await page.context().newPage(); // this tab goes to the background
  await other.goto('about:blank');
  await page.waitForTimeout(8000);
  await page.bringToFront();
  await page.reload();
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  expect(await remaining(page), 'time spent in the background and refreshing counts').toBeLessThanOrEqual(23);
});

test('restarting the quiz starts a full new countdown (the kept receipts are dropped)', async ({ page }) => {
  await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i);
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(7000);
  expect(await remaining(page)).toBeLessThanOrEqual(24);
  await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i); // a new start of the same quiz
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  expect(await remaining(page), 'a new attempt gets its own full 30 seconds').toBeGreaterThanOrEqual(27);
  await page.reload();
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  expect(await remaining(page), 'and a refresh of the new attempt does not inherit the old deadline').toBeGreaterThanOrEqual(25);
});

test('the kept receipts live in sessionStorage only (never localStorage)', async ({ page }) => {
  await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i);
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  const where = await page.evaluate(() => ({
    local: Object.keys(localStorage).filter((k) => /QuestionReceipts/i.test(k)),
    session: Object.keys(sessionStorage).filter((k) => /QuestionReceipts/i.test(k))
  }));
  expect(where.local).toEqual([]);
  expect(where.session.length).toBe(1);
});
