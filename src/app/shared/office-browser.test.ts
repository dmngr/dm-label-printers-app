import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makeOfficeRequest, restoreOfficeRequest, validOfficeSession } from './office-browser.ts';

test('office profile retains a public request across headless launches and keeps its secret out of the reference', async () => {
  const now = 1800000000;
  const a = await makeOfficeRequest(now);
  const b = await makeOfficeRequest(now);
  assert.notEqual(a.publicRequest, b.publicRequest);
  assert.equal(a.publicRequest, 'office2.1800000300.' + createHash('sha256').update(a.bearer).digest('hex'));
  assert.deepEqual(await restoreOfficeRequest(a.bearer, now + 10), a);
  assert.equal(await restoreOfficeRequest(a.bearer, now + 300), undefined);
  assert.equal(validOfficeSession({ store: '193624', bearer: a.publicRequest, expires: now + 1 }, now), false);
  assert.equal(validOfficeSession({ store: '193624', bearer: a.bearer, expires: now + 900 }, now), true);
  assert.equal(validOfficeSession({ store: '193624', bearer: a.bearer, expires: now }, now), false);
});

test('a broader office session can never be restored', async () => {
  const { bearer } = await makeOfficeRequest(1800000000);
  assert.equal(validOfficeSession({ bearer, expires: 1800000010 }, 1800000000), false);
  assert.equal(validOfficeSession({ bearer, store: '303985', expires: 1800000010 }, 1800000000), false);
});
