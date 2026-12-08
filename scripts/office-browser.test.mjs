import assert from 'node:assert/strict';
import test from 'node:test';
import { officeProfile } from './office-browser.mjs';
test('the office runner selects an isolated Edge profile on DM-SOFT only', () => {
  assert.equal(
    officeProfile('prepare', 'win32', 'dm-soft', 'C:\\Users\\Office\\AppData\\Local'),
    'C:\\Users\\Office\\AppData\\Local\\Label Ninja\\Office Browser',
  );
  for (const host of ['crats-aristot-kds2', 'DESKTOP-625VEL4', 'DM-SOFT.local'])
    assert.throws(() => officeProfile('check', 'win32', host, 'C:\\Users\\Office'));
  assert.throws(() => officeProfile('prepare', 'darwin', 'DM-SOFT', '/tmp'));
});
