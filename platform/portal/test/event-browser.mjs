// Run from platform/portal after building the portal. Only the local commerce snapshot is used.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { workspace } from '../../test/support.js';
import { about } from '../../lib/about.js';
import { portalData } from '../../lib/portal.js';
import { render } from '../dist/server/entry.mjs';

const origin = 'http://127.0.0.1:8674';
const client = resolve('dist/client');

test('event details keep the same snapshot and command across tabs', { timeout: 180000 }, async (t) => {
  const w = workspace();
  t.after(() => w.remove());
  const data = portalData(w.catalog(), { about: about(resolve('../catalog.yaml')) });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const chosen = data.events.find((e) => e.id === 'commerce.member.registered.v1');
  const empty = data.events.find((e) => e.format === 'PROTOBUF');
  for (const width of [1440, 360, 768]) {
    const lang = width === 360 ? 'ko' : 'en';
    const event = width === 768 ? { ...empty, subscribers: [], changes: [] } : chosen;
    const url = origin + '/events/' + event.id + '/';
    const snapshot = { ...data, events: [event], sync: { stale: true, checkedAt: '2026-01-01T00:00:00Z' } };
    const result = await render(new Request(url, { headers: { 'Accept-Language': lang } }), snapshot);
    assert.equal(result.status, 200);
    const page = await browser.newPage({
      viewport: { width, height: 800 },
      hasTouch: width === 360,
      reducedMotion: 'reduce',
    });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/*', (route) => {
      const u = new URL(route.request().url());
      // The portal may probe the identity provider for third-party cookie support. Stay offline.
      if (
        u.pathname === '/realms/platform/protocol/openid-connect/3p-cookies/step1.html' &&
        route.request().method() === 'GET'
      )
        return route.abort();
      if (u.origin !== origin || route.request().method() !== 'GET' || u.pathname === '/map.json') {
        errors.push(u.pathname);
        return route.abort();
      }
      if (u.pathname === new URL(url).pathname) return route.fulfill({ body: result.body, contentType: 'text/html' });
      const file = resolve(client, '.' + u.pathname);
      if (!file.startsWith(client + sep)) return route.abort();
      return route.fulfill({ path: file });
    });
    await page.goto(url);
    const panel = page.locator('[role=tabpanel]:visible');
    const tabs = page.getByRole('tab');
    const current = async (id) => {
      await page.locator('#' + id + '[role=tabpanel]:visible').waitFor({ timeout: 6000 });
      assert.equal(await panel.count(), 1);
      assert.equal(await page.locator('[role=tab][aria-selected=true]').getAttribute('aria-controls'), id);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    };
    await current('schema');
    assert.equal(await tabs.count(), 4);
    assert.ok((await tabs.nth(1).boundingBox()).y < 756);
    assert.ok((await page.locator('main [role=status]').first().textContent()).trim());
    await panel.locator('details').last().locator('summary').click();
    assert.ok((await panel.textContent()).includes(event.source.trim().slice(0, 15)));
    const flow = page.locator('details[data-event-flow]');
    if (!(await flow.evaluate((x) => x.open))) await flow.locator('summary').click();
    await flow.locator('.react-flow__node').first().waitFor();
    assert.equal(await flow.locator('.react-flow__node').count(), event.subscribers.length + 2);
    assert.equal(await flow.locator('.react-flow__edge').count(), event.subscribers.length + 1);
    assert.equal(
      await flow.locator('a[data-id="' + event.owner + '"]').getAttribute('href'),
      '/services/' + event.owner + '/',
    );
    if (width === 360) await flow.locator('summary').tap();
    await tabs.first().focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await tabs.nth(1).evaluate((x) => x === document.activeElement), true);
    await current('schema');
    await page.keyboard.press('Space');
    await current('receive');
    const add = panel.locator('ojak-add');
    const command = add.locator('[data-command]');
    const copy = add.locator('button');
    if (event.privacy !== 'none') {
      await add.locator('[data-purpose]').fill('  ');
      assert.equal(await copy.isDisabled(), true);
      await add.locator('[data-purpose]').fill('fulfill orders');
      assert.ok((await command.innerText()).includes('fulfill orders'));
    }
    await add.locator('input[type=checkbox]').first().check();
    const expected = await command.innerText();
    assert.match(expected, /--fields /);
    await tabs.nth(2).click();
    await current('users');
    assert.equal(await panel.locator('tbody tr').count(), event.subscribers.length);
    await page.goBack();
    await current('receive');
    assert.equal(await command.innerText(), expected);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    await copy.click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected);
    await page.goForward();
    await current('users');
    await tabs.nth(2).focus();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await current('changes');
    assert.equal(new URL(page.url()).hash, '#changes');
    await page.reload();
    await current('changes');
    await tabs.last().focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await current('schema');
    assert.deepEqual(errors, []);
    await page.close();
  }
});
