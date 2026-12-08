// Run after a production build. All HTTP requests are intercepted before they reach a network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { runOffice } from './office-browser.mjs';

const build = new URL('../dist/dm-label-printers-app/browser/', import.meta.url);
const profile = await mkdtemp(path.join(tmpdir(), 'label-office-smoke-'));
const api = 'https://qqk5lvoos7ljgftlleth5ize2i0nwkxe.lambda-url.eu-west-1.on.aws/api/v1/me/office-session';
let approvedRequest;
let validations = 0;
async function withBrowser(action, testProfile = profile) {
  const context = await chromium.launchPersistentContext(testProfile, {
    channel: process.platform === 'win32' ? 'msedge' : 'chrome',
    headless: true,
    serviceWorkers: 'block',
    chromiumSandbox: true,
  });
  try {
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.href === api) {
        const bearer = route.request().headers().authorization?.slice(7) ?? '';
        const reference = 'office1.' + bearer.split('.')[1] + '.' + createHash('sha256').update(bearer).digest('hex');
        validations++;
        return route.fulfill({
          status: approvedRequest && reference === approvedRequest ? 200 : 401,
          json: {
            group: 'crats',
            expires: Math.floor(Date.now() / 1000) + 600,
          },
        });
      }
      if (url.origin !== 'https://app.label.ninja' || !/^\/[\w.-]*$/.test(url.pathname)) return route.abort();
      const filename = url.pathname.slice(1) || 'index.html';
      const contentType = filename.endsWith('.js') ? 'text/javascript' : filename.endsWith('.css') ? 'text/css' : 'text/html';
      try {
        return await route.fulfill({ body: await readFile(new URL(filename, build)), contentType });
      } catch {
        return route.fulfill({ status: 404 });
      }
    });
    return await runOffice(action, context);
  } finally {
    await context.close();
  }
}
try {
  const prepared = await withBrowser('prepare');
  assert.equal(prepared.status, 'pending');
  assert.deepEqual(await withBrowser('prepare'), prepared);
  approvedRequest = prepared.request;
  assert.deepEqual(await withBrowser('check'), { status: 'approved', group: 'crats' });
  assert.deepEqual(await withBrowser('check'), { status: 'approved', group: 'crats' });
  await assert.rejects(withBrowser('check', path.join(profile, 'second')), /unavailable/);
  approvedRequest = undefined;
  await assert.rejects(withBrowser('check'), /unavailable/);
  assert.equal(validations, 3);
  console.log('Verified request persistence, live approval, profile isolation, and revocation in headless Chromium.');
} finally {
  await rm(profile, { recursive: true, force: true });
}
