// 포털의 모든 종류의 화면이 WCAG 2.2 AA에서 마크업으로 정할 수 있는 조건을 지키는지 확인한다.
// 대비는 theme.test.js가 본다. 초점의 이동과 가려짐, 확대했을 때의 넘침은 브라우저에서 확인한다(portal/design.md의 Accessibility).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { builtPortal, NO_PORTAL, workspace } from './support.js';
import { portalData } from '../lib/portal.js';
import { answer } from '../lib/portal-api.js';

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<!--[\s\S]*?-->|<!doctype[^>]*>/gi;
/** HTML을 요소의 나무로 읽는다. 포털이 만드는 바른 HTML만 다룬다. */
function read(html) {
  const root = { tag: '#root', attrs: {}, children: [], text: '' }, all = [];
  let at = root;
  for (const [, close, tag, attrs, self, text] of html.replace(RAW, '').matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g)) {
    if (text !== undefined) { for (let e = at; e; e = e.parent) e.text += text; continue; }
    if (close) { while (at.parent && at.tag !== tag) at = at.parent; at = at.parent ?? root; continue; }
    const element = { tag, parent: at, children: [], text: '', attrs: Object.fromEntries([...attrs.matchAll(/([^\s=]+)(?:="([^"]*)"|='([^']*)')?/g)].map(([, name, a, b]) => [name, a ?? b ?? ''])) };
    at.children.push(element); all.push(element);
    if (!VOID.has(tag) && !self) at = element;
  }
  return all;
}
const inside = (e, check) => { for (let p = e.parent; p; p = p.parent) if (check(p)) return p; };
const shown = (e) => !('hidden' in e.attrs) && e.attrs['aria-hidden'] !== 'true' && !inside(e, (p) => 'hidden' in p.attrs || p.attrs['aria-hidden'] === 'true' || p.tag === 'template');

let w, render, data, pages;
before(async () => {
  if (NO_PORTAL) return;
  w = workspace();
  const catalog = w.catalog();
  const proposal = { name: 'drafts', contract: 'order-openapi', service: 'order', revision: 1, at: '2026-01-01T00:00:00Z', url: 'https://example.com/', merged: false, changes: [{ kind: 'Added', id: 'a', summary: 'a' }], broken: false };
  data = portalData(catalog, { proposals: [proposal] });
  ({ render } = await import(pathToFileURL(`${builtPortal()}/server/entry.mjs`)));
  const one = (items, key) => [...new Map(items.map((x) => [key(x), x])).values()];
  const paths = ['/', '/apis/', '/events/', '/services/', '/teams/', '/health/', '/map/', '/search/', '/none/', '/services/order/',
    ...one(data.apis, (a) => a.kind).map((a) => `/apis/${a.id}/`), `/events/${data.events[0].id}/`,
    ...one(data.services.flatMap((s) => s.specs.map((x) => ({ type: x.type, id: s.id }))), (x) => x.type).map((x) => `/services/${x.id}/${x.type}/`)];
  pages = await Promise.all(paths.flatMap((path) => ['en', 'ko'].map(async (language) => {
    const { body } = await render(new Request(`http://localhost${path}`, { headers: { 'accept-language': language } }), data);
    return { at: `${path} (${language})`, language, all: read(body) };
  })));
});
after(() => w?.remove());
test('Event detail and summary distinguish segment deletion from compaction', { skip: NO_PORTAL }, async () => {
  const sample = w.catalog();
  for (const [id, policy, ms, en, ko] of [
    ['commerce.member.withdrawn.v1', ['compact'], 259200000, 'No time-based deletion', '시간 기준 삭제 미적용'],
    ['commerce.wms.outbound-shipped.v1', ['compact', 'delete'], 3600000, 'Segment age limit: 1 hour', '세그먼트 삭제 기준: 1시간'],
    ['commerce.member.withdrawn.v1', ' delete, compact ', '0', 'Segment age limit: 0 milliseconds', '세그먼트 삭제 기준: 0밀리초'],
  ]) {
    const config = sample.topics.get(id).kafka.config;
    config['cleanup.policy'] = policy;
    config['retention.ms'] = ms;
    const snapshot = portalData(sample);
    const api = await answer(snapshot, {}, '/events/' + id, new URLSearchParams());
    assert.equal(JSON.parse(api.body).retentionDays, Number(ms) / 86400000);
    for (const [language, expected] of [['en', en], ['ko', ko]]) {
      for (const prefix of ['/events/', '/summary/events/']) {
        const r = await render(new Request('http://localhost' + prefix + id + '/', { headers: { 'accept-language': language } }), snapshot);
        assert.equal(r.status, 200);
        assert.ok(r.body.includes(expected), prefix + id + ': ' + expected);
      }
    }
  }
});

/** 화면마다 조건에 어긋난 것을 모아 한 번에 알린다. */
const each = (name, find) => test(name, { skip: NO_PORTAL }, () => {
  const wrong = pages.flatMap((page) => find(page).map((what) => `${page.at}: ${what}`));
  assert.deepEqual(wrong, []);
});
const named = (e, all) => {
  const { id } = e.attrs, by = e.attrs['aria-labelledby']?.split(' ').map((x) => all.find((y) => y.attrs.id === x)?.text ?? '').join('');
  return (e.attrs['aria-label'] ?? '') + (by ?? '') + (all.find((l) => l.tag === 'label' && id && l.attrs.for === id)?.text ?? '') + (inside(e, (p) => p.tag === 'label')?.text ?? '');
};
const show = (e) => `<${e.tag} ${Object.entries(e.attrs).filter(([k]) => k !== 'class').map(([k, v]) => `${k}="${v}"`).join(' ')}>`;

each('화면의 언어와 제목이 있고, 첫 링크로 본문에 바로 간다', ({ all, language }) => {
  const first = all.find((e) => shown(e) && (e.tag === 'button' || (e.tag === 'a' && 'href' in e.attrs))), main = all.filter((e) => e.tag === 'main');
  return [
    all.find((e) => e.tag === 'html').attrs.lang !== language && 'lang',
    !all.find((e) => e.tag === 'title')?.text.trim() && 'title',
    (main.length !== 1 || first?.attrs.href !== `#${main[0].attrs.id}`) && `skip link: ${first && show(first)}`,
  ].filter(Boolean);
});
each('h1은 하나이고 제목의 단계를 건너뛰지 않는다', ({ all }) => {
  const levels = all.filter((e) => /^h[1-6]$/.test(e.tag) && shown(e)).map((e) => +e.tag[1]);
  return [levels.filter((l) => l === 1).length !== 1 && `h1 ${levels}`, levels.some((l, i) => i > 0 && l > levels[i - 1] + 1) && `order ${levels}`].filter(Boolean);
});
each('입력 칸, 선택 상자, 버튼, 링크에는 이름이 있다', ({ all }) => all.filter((e) => {
  if (['input', 'select', 'textarea'].includes(e.tag)) return e.attrs.type !== 'hidden' && !named(e, all).trim();
  if (['button', 'summary', 'a'].includes(e.tag)) return shown(e) && !(e.text + named(e, all)).trim();
  return false;
}).map(show));
each('보이는 이름은 읽어 주는 이름에 들어 있다', ({ all }) => all.filter((e) => ['button', 'a', 'summary'].includes(e.tag) && e.attrs['aria-label'] && /\p{L}{2}/u.test(e.text) && !e.attrs['aria-label'].includes(e.text.trim())).map(show));
each('id는 겹치지 않고, 다른 요소를 가리키는 속성에는 그 요소가 있다', ({ all }) => {
  const ids = all.map((e) => e.attrs.id).filter(Boolean), have = new Set(ids);
  const refs = all.flatMap((e) => ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls'].flatMap((name) => (e.attrs[name] ?? '').split(' ').filter(Boolean)).concat(e.tag === 'a' && /^#./.test(e.attrs.href ?? '') ? [decodeURIComponent(e.attrs.href.slice(1))] : []));
  return [...ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `duplicate ${id}`), ...refs.filter((id) => !have.has(id)).map((id) => `missing ${id}`)];
});
each('표의 제목 칸에는 방향이, 표에는 이름이 있다', ({ all }) => [
  ...all.filter((e) => e.tag === 'th' && !['col', 'row'].includes(e.attrs.scope)).map(show),
  ...all.filter((e) => e.tag === 'table' && !named(e, all).trim() && !e.children.some((c) => c.tag === 'caption' && c.text.trim())).map(show),
]);
each('같은 종류의 영역이 여럿이면 이름으로 구분한다', ({ all }) => ['nav', 'aside', 'search'].flatMap((kind) => {
  const names = all.filter((e) => (e.tag === kind || e.attrs.role === kind) && shown(e)).map((e) => named(e, all).trim());
  return names.length > 1 && (new Set(names).size < names.length || names.includes('')) ? [`${kind}: ${names.join(' | ')}`] : [];
}));
each('확대를 막지 않고, 키보드 순서를 바꾸지 않는다', ({ all }) => [
  ...all.filter((e) => e.attrs.name === 'viewport' && /maximum-scale|user-scalable/.test(e.attrs.content)).map(show),
  ...all.filter((e) => +e.attrs.tabindex > 0).map(show),
]);

test('누르는 컨트롤의 높이는 24px 이상이고, 터치 화면에서는 44px 이상이다', () => {
  const css = readFileSync(new URL('../portal/src/styles/tokens.css', import.meta.url), 'utf8');
  const px = (name) => 16 * parseFloat(new RegExp(`--spacing-${name}: ([\\d.]+)rem;`).exec(css)[1]);
  assert.ok(px('control') >= 24 && px('touch') >= 44);
});
