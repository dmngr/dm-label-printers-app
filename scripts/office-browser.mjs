// Run only on the office PC as the Windows user who will use this dedicated browser.
import { hostname } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const officeOrigin = 'https://app.label.ninja';
export function officeProfile(action, platform, host, localAppData) {
  if (!['prepare', 'check', 'preview', 'connect', 'test-status', 'test-print'].includes(action)) throw Error('Use prepare or check.');
  if (
    platform !== 'win32' ||
    host.toUpperCase() !== 'DM-SOFT' ||
    !localAppData ||
    !(/^[a-z]:[\\/]/i.test(localAppData) && path.win32.isAbsolute(localAppData))
  )
    throw Error('Run this command as the office user on DM-SOFT.');
  return path.win32.join(localAppData, 'Label Ninja', 'Office Browser');
}
export async function runOffice(action, context) {
  const page = await context.newPage();
  const address = officeOrigin + '/#/office-browser?action=' + action;
  await page.route('**/*', (route) => {
    const target = new URL(route.request().url());
    if (route.request().isNavigationRequest() && target.origin !== officeOrigin) return route.abort();
    return route.fallback();
  });
  await page.goto(address, { waitUntil: 'domcontentloaded' });
  if (page.url() !== address) throw Error('Unexpected office application address.');
  const request = page.locator('[data-office-request]');
  const approved = page.locator('[data-office-status="approved"]');
  const message = page.locator('p[role="status"]');
  await request.or(approved).or(message).first().waitFor({ timeout: 15000 });
  if (await approved.isVisible()) {
    const buttons = {
      preview: 'Check KDS 2',
      connect: 'Connect KDS 2',
      'test-status': 'Check test receipt',
      'test-print': 'Print one OCOM test (55 × 25 mm)',
    };
    if (!buttons[action]) return { status: 'approved', group: 'crats', store: '193624' };
    await page.getByRole('button', { name: buttons[action], exact: true }).click();
    const result = page.locator('[data-office-result]');
    await result.waitFor({ timeout: 30000 });
    return JSON.parse(await result.textContent());
  }
  if (!(await request.isVisible())) throw Error('Office approval is unavailable. Use prepare to start a new request.');
  if (action === 'prepare') {
    const reference = (await request.textContent())?.trim();
    const proof = JSON.parse(reference);
    const fingerprint = (await page.locator('[data-office-fingerprint]').textContent())?.trim();
    if (!/^office2\.[1-9][0-9]{9}\.[a-f0-9]{64}$/.test(proof.request) || !/^[a-f0-9]{64}$/.test(fingerprint))
      throw Error('Malformed public browser request.');
    return { status: 'pending', group: 'crats', store: '193624', fingerprint, proof };
  }
  if (action !== 'check') throw Error('Check office approval before using KDS 2.');
  await page.getByRole('button', { name: 'Check approval' }).click();
  await approved.waitFor({ timeout: 15000 }).catch(() => {
    throw Error('Approval is pending, expired, or could not be verified.');
  });
  return { status: 'approved', group: 'crats', store: '193624' };
}
async function main() {
  const [action, ...extra] = process.argv.slice(2);
  if (extra.length) throw Error('Use prepare or check.');
  const profile = officeProfile(action, process.platform, hostname(), process.env.LOCALAPPDATA);
  const context = await chromium.launchPersistentContext(profile, { channel: 'msedge', headless: true, chromiumSandbox: true });
  try {
    console.log(JSON.stringify(await runOffice(action, context)));
  } finally {
    await context.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
