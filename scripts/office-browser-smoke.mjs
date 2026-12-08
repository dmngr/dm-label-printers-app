// Run after a production build. All HTTP requests are intercepted before they reach a network.
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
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
let connects = 0;
let prints = 0;
const generation = 'ca6c147c-23f4-4db4-b6ab-331db535b175';
async function withBrowser(action, testProfile = profile) {
  const context = await chromium.launchPersistentContext(testProfile, {
    channel: process.platform === 'win32' ? 'msedge' : 'chrome',
    headless: true,
    serviceWorkers: 'block',
    chromiumSandbox: true,
  });
  try {
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.href === api) {
        const bearer = route.request().headers().authorization?.slice(7) ?? '';
        const reference = 'office2.' + bearer.split('.')[1] + '.' + createHash('sha256').update(bearer).digest('hex');
        validations++;
        return route.fulfill({
          status: approvedRequest && reference === approvedRequest ? 200 : 401,
          json: {
            group: 'crats',
            store: '193624',
            expires: Math.floor(Date.now() / 1000) + 600,
          },
        });
      }
      if (url.href.startsWith(api + '/')) {
        const bearer = route.request().headers().authorization?.slice(7) ?? '';
        const reference = 'office2.' + bearer.split('.')[1] + '.' + createHash('sha256').update(bearer).digest('hex');
        if (!approvedRequest || reference !== approvedRequest) return route.fulfill({ status: 401, json: {} });
        const op = url.href.slice(api.length + 1),
          method = route.request().method();
        if (op === 'preview' && method === 'GET') return route.fulfill({ json: { status: connects ? 'online' : 'available', generation } });
        if (op === 'connect' && method === 'POST') {
          assert.deepEqual(route.request().postDataJSON(), { generation });
          connects++;
          return route.fulfill({ json: { status: 'requested' } });
        }
        if (op === 'test-status' && method === 'GET') return route.fulfill({ json: { status: prints ? 'accepted' : 'unsent' } });
        if (op === 'test-print' && method === 'POST') {
          assert.equal(route.request().postData(), null);
          prints++;
          return route.fulfill({ json: { status: 'accepted' } });
        }
        return route.abort();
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
  const second = await withBrowser('prepare');
  assert.equal(second.proof.request, prepared.proof.request);
  assert.equal(second.fingerprint, prepared.fingerprint);
  const key = createPublicKey({ format: 'der', type: 'spki', key: Buffer.from(prepared.proof.publicKey, 'base64url') });
  assert.equal(
    verify(
      'sha256',
      Buffer.from('label-ninja/DM-SOFT/193624/v2\n' + prepared.proof.request),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(prepared.proof.signature, 'base64url'),
    ),
    true,
  );
  approvedRequest = prepared.proof.request;
  assert.deepEqual(await withBrowser('check'), { status: 'approved', group: 'crats', store: '193624' });
  assert.deepEqual(await withBrowser('check'), { status: 'approved', group: 'crats', store: '193624' });
  assert.equal((await withBrowser('connect')).status, 'requested');
  assert.equal((await withBrowser('preview')).status, 'online');
  assert.equal((await withBrowser('test-status')).status, 'unsent');
  assert.equal((await withBrowser('test-print')).status, 'accepted');
  assert.equal((await withBrowser('test-print')).status, 'accepted');
  assert.equal(connects, 1);
  assert.equal(prints, 1);
  await assert.rejects(withBrowser('check', path.join(profile, 'second')), /unavailable/);
  approvedRequest = undefined;
  await assert.rejects(withBrowser('check'), /unavailable/);
  assert.equal(validations, 8);
  console.log(
    'Verified the signed office request, profile isolation, revocation, one connection and one mocked commissioning POST in headless Chromium.',
  );
} finally {
  await rm(profile, { recursive: true, force: true });
}
