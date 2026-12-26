import { readFile } from 'node:fs/promises';
import { request, type Page } from '@playwright/test';

/** Shared e2e pairing state: the server writes one single-use author code, so global setup exchanges it once. */
export const e2ePort = process.env.E2E_PORT ?? '3101';
export const e2eOrigin = `http://127.0.0.1:${e2ePort}`;
export const authorStatePath = `data/e2e-${e2ePort}/author-state.json`;

/** Pairs `page` with the saved author cookie; unlike a code, it does not use up the server's ten pairing attempts a minute. */
export async function reuseAuthorCookie(page: Page): Promise<void> {
  const state = JSON.parse(await readFile(authorStatePath, 'utf8')) as { cookies: Parameters<ReturnType<Page['context']>['addCookies']>[0] };
  await page.context().addCookies(state.cookies);
}

/** Mints a fresh browser pairing code for `role` using the author cookie saved by global setup. */
export async function issueBrowserCode(role: 'author' | 'learner' | 'spectator' = 'author'): Promise<string> {
  const author = await request.newContext({ baseURL: e2eOrigin, storageState: authorStatePath, extraHTTPHeaders: { origin: e2eOrigin } });
  try {
    const response = await author.post('/api/pairing-codes', { data: { role, client: 'browser' } });
    if (!response.ok()) throw new Error(`Could not issue a ${role} code (${response.status()})`);
    return ((await response.json()) as { code: string }).code;
  } finally { await author.dispose(); }
}
