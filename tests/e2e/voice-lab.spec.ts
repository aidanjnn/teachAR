import { expect, test, type Page, type Route } from '@playwright/test';
import { issueBrowserCode, reuseAuthorCookie } from './pairing.js';

// Chromium's fake capture device misbehaves when several contexts call getUserMedia at once,
// so this file runs its tests one after another in a single worker.
test.describe.configure({ mode: 'default' });

/** Narration and label routes need an author; the e2e server runs with pairing on, so pair through the page's own form. */
async function pairAsAuthor(page: Page) {
  await expect(page.locator('#pair-state')).toContainText('Pair this browser');
  await page.getByLabel('Pairing code').fill(await issueBrowserCode('author'));
  await page.getByRole('button', { name: 'Pair browser' }).click();
  await expect(page.locator('#pair-state')).toHaveText('Connected as author.');
}

test('records narration with the fake microphone and transcribes it in mock mode', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/voice-lab.html');
  await expect(page.locator('#provider')).toHaveText('AI provider: mock');
  await pairAsAuthor(page);
  await page.getByRole('button', { name: 'Record' }).click();
  await expect(page.locator('#narration-status')).toHaveText('Recording…');
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('#narration-status')).toContainText('Recorded');
  await expect(page.locator('#capture-duration')).not.toHaveText('—');
  await expect(page.locator('#capture-offset')).toContainText('ms');
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();
  await page.getByRole('button', { name: 'Transcribe' }).click();
  await expect(page.locator('#transcript-table tbody tr')).toHaveCount(4);
  await expect(page.locator('#transcript-source')).toHaveText('fixture');
  expect(errors).toEqual([]);
});

test('labels simulated segments with fallback provenance and coaches in text mode', async ({ page }) => {
  await page.goto('/voice-lab.html');
  await pairAsAuthor(page);
  await page.getByRole('button', { name: 'Use fixture transcript' }).click();
  await page.locator('#segment-count').selectOption('3');
  await page.getByRole('button', { name: 'Generate labels' }).click();
  await expect(page.locator('#labels-table tbody tr')).toHaveCount(3);
  await expect(page.locator('#labels-provenance')).toHaveText('fallback');
  await page.getByRole('button', { name: 'Connect coach' }).click();
  await expect(page.locator('#coach-mode')).toHaveText('text');
  await expect(page.locator('#coach-note')).toContainText('not a saved guide');
  await page.locator('#question').fill('What now?');
  await page.getByRole('button', { name: 'Ask by text' }).click();
  await expect(page.locator('#coach-answer')).toContainText('Step 1.');
  await expect(page.locator('#coach-source')).toHaveText('fallback');
  await page.locator('#steps').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Ask by text' }).click();
  await expect(page.locator('#coach-answer')).toContainText('Step 2.');
  await page.getByRole('button', { name: 'Ask by text' }).dblclick();
  await expect(page.locator('#coach-answer')).toContainText('Step 2.');
  await expect(page.locator('#coach-answer')).not.toContainText('dropped');
  await page.getByRole('button', { name: 'Repeat step' }).click();
  await expect(page.locator('#coach-answer')).toContainText('New attempt');
  await page.getByRole('button', { name: 'Ask by text' }).click();
  await expect(page.locator('#coach-answer')).toContainText('Step 2.');
});

test('coach answers locally when the server cannot be reached and fits a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/voice-lab.html');
  await expect(page.locator('#pair-state')).toContainText('Pair this browser');
  await page.getByRole('button', { name: 'Connect coach' }).click();
  await expect(page.locator('#coach-mode')).toHaveText('text');
  await expect(page.locator('#coach-note')).toContainText('The server refused a live session (401)');
  await page.route('**/api/coach', route => route.abort());
  await page.locator('#question').fill('Help');
  await page.getByRole('button', { name: 'Ask by text' }).click();
  await expect(page.locator('#coach-answer')).toContainText('Place the base.');
  await expect(page.locator('#coach-source')).toHaveText('fallback');
  await expect(page.locator('#coach-note')).toContainText('The server refused a live session (401)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('new labels replace a coach that is still connecting or answering', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await reuseAuthorCookie(page);
  await page.goto('/voice-lab.html');
  await page.getByRole('button', { name: 'Use fixture transcript' }).click();
  let release = () => {};
  const hold = async (route: Route) => { await new Promise<void>(resolve => { release = resolve; }); await route.continue().catch(() => undefined); };
  await page.route('**/api/live/sessions', hold);
  const offered = page.waitForRequest('**/api/live/sessions');
  await page.getByRole('button', { name: 'Connect coach' }).click();
  await offered;
  await page.getByRole('button', { name: 'Generate labels' }).click();
  await expect(page.locator('#labels-provenance')).toHaveText('fallback');
  release();
  await page.unroute('**/api/live/sessions');
  await page.waitForTimeout(300);
  await expect(page.locator('#coach-mode')).toHaveText('idle');

  await page.getByRole('button', { name: 'Connect coach' }).click();
  await expect(page.locator('#coach-mode')).toHaveText('text');
  await page.route('**/api/coach', hold);
  await page.locator('#question').fill('What now?');
  const asked = page.waitForRequest('**/api/coach');
  await page.getByRole('button', { name: 'Ask by text' }).click();
  await asked;
  await page.getByRole('button', { name: 'Generate labels' }).click();
  await expect(page.locator('#coach-mode')).toHaveText('idle');
  release();
  await page.unroute('**/api/coach');
  await page.getByRole('button', { name: 'Connect coach' }).click();
  await expect(page.getByRole('button', { name: 'Ask by text' })).toBeEnabled();
  await expect(page.locator('#coach-answer')).toHaveText('No answer yet.');
  expect(errors).toEqual([]);
});
