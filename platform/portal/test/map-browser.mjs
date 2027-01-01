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
const paint = (page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

test(
  'the built service map retains its routes, accessible relations and keyboard selection',
  { timeout: 240000 },
  async (t) => {
    const w = workspace();
    t.after(() => w.remove());
    const data = portalData(w.catalog(), { about: about(resolve('../catalog.yaml')) });
    const snapshot = async (path, lang) => {
      const result = await render(new Request(origin + path, { headers: { 'Accept-Language': lang } }), data);
      assert.equal(result.status, 200);
      return result.body;
    };
    const payload = await snapshot('/map.json', 'en');
    const { source, whole } = JSON.parse(payload);
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
    t.after(() => browser.close());
    for (const width of [360, 768, 1440]) {
      const lang = width === 1440 ? 'en' : 'ko';
      const html = await snapshot('/map/', lang);
      const page = await browser.newPage({
        viewport: { width, height: 860 },
        hasTouch: width === 360,
        reducedMotion: 'reduce',
      });
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/map/') return route.fulfill({ body: html, contentType: 'text/html' });
        if (url.pathname === '/map.json') return route.fulfill({ body: payload, contentType: 'application/json' });
        const path = resolve(client, '.' + url.pathname);
        if (!path.startsWith(client + sep)) return route.abort();
        return route.fulfill({ path });
      });
      await page.goto(origin + '/map/');
      const map = page.locator('[data-map]');
      const order = map.locator('a[data-id="order"]');
      await order.waitFor();
      await map.locator('.line').first().waitFor({ state: 'attached' });
      await paint(page);
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
      assert.equal(await map.locator('.react-flow__node').count(), source.services.length);
      assert.equal(await map.locator('.line').count(), whole['services '].lines.length);
      assert.equal(await page.locator('[data-relation-list] li').count(), whole['services '].lines.length);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (width === 360) {
        await page.locator('[data-do=fit]').tap();
        await paint(page);
        await order.tap();
      } else {
        await order.focus();
        await page.keyboard.press('Shift+ArrowDown');
        assert.match(new URL(page.url()).searchParams.get('at'), /order:0:40/);
        await page.keyboard.press('Enter');
      }
      await page.waitForURL('**/map/?focus=order');
      await page.locator('[data-panel]').waitFor();
      await page.goBack();
      await paint(page);
      assert.equal(new URL(page.url()).searchParams.has('focus'), false);
      assert.equal(await map.locator('a[data-id]').count(), source.services.length);
      if (width === 1440) {
        const event = source.messages.find((m) => m.kind === 'event' && m.users.length);
        await page.goto(origin + '/map/?focus=' + encodeURIComponent(event.id));
        await map.locator('a.event').waitFor();
        await map.locator('.line').first().waitFor({ state: 'attached' });
        const endpoints = await map
          .locator('.line')
          .evaluateAll((paths) => paths.map((p) => [p.dataset.from, p.dataset.to]));
        assert.deepEqual(
          endpoints.sort(),
          [[event.owner, event.id], ...event.users.map((u) => [event.id, u.service])].sort(),
        );
        await page.goto(origin + '/map/');
        await map.locator('a[data-id="order"]').waitFor();
        await map.locator('.line').first().waitFor({ state: 'attached' });

        for (const format of ['svg', 'png']) {
          const action = page.locator('[data-do=' + format + ']');
          await action.evaluate((el) => {
            el.closest('details').open = true;
          });
          const download = page.waitForEvent('download');
          await action.click();
          const file = readFileSync(await (await download).path());
          if (format === 'svg')
            assert.equal(file.toString().match(/data-from=/g).length >= whole['services '].lines.length, true);
          else assert.deepEqual([...file.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
        }
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  },
);
