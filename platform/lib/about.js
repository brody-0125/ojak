// 스펙에 적을 자리가 없는 정보(도메인, 서비스 설명, 담당자, 문서 링크, 검색 동의어)를 catalog.yaml에서 읽는다.
import { existsSync, readFileSync } from 'node:fs';
import { readYaml } from './yamldoc.js';
import { fail } from './fail.js';

const FILE = new URL('../catalog.yaml', import.meta.url), WHERE = 'platform/catalog.yaml';
const isMap = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isText = (x) => typeof x === 'string' && x.trim() !== '';
const isUrl = (x) => isText(x) && /^https?:\/\//.test(x) && URL.canParse(x);
const KEYS = { root: ['editUrl', 'gitlabUrl', 'install', 'teams', 'domains', 'services', 'synonyms'], team: ['contacts', 'links'], domain: ['title', 'description'], service: ['domain', 'description', 'contacts', 'links'], link: ['title', 'url'] };

const isEmail = (x) => isText(x) && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x);
/** 담당자는 GitLab 사용자 이름이나 이메일로 적는다. */
const isPerson = (x) => isEmail(x) || (isText(x) && /^\w[\w.-]*$/.test(x));

function known(value, kind, at) {
  if (!isMap(value)) fail(`${WHERE}: ${at} must be a list of names and values`);
  const wrong = Object.keys(value).filter((k) => !KEYS[kind].includes(k));
  if (wrong.length) fail(`${WHERE}: ${at} has an unknown name: ${wrong.join(', ')}. Allowed names: ${KEYS[kind].join(', ')}`);
  return value;
}
const text = (value, at) => (value === undefined || isText(value) ? value : fail(`${WHERE}: ${at} must be text`));

function links(list, at) {
  if (list !== undefined && !Array.isArray(list)) fail(`${WHERE}: ${at}.links must be a list`);
  for (const l of list ?? []) { known(l, 'link', `${at}.links`); if (!isText(l.title) || !isUrl(l.url)) fail(`${WHERE}: each link of ${at} needs a title and a url that starts with http:// or https://`); }
}
function contacts(list, at) {
  if (list === undefined) return;
  if (!Array.isArray(list) || !list.length || !list.every(isPerson)) fail(`${WHERE}: ${at}.contacts must be a list of GitLab user names or email addresses, such as [order-dev1, kim@example.com]`);
  if (new Set(list).size !== list.length) fail(`${WHERE}: ${at}.contacts has the same person twice`);
}

/** 잘못 적은 내용이 조용히 빠지지 않게 모두 확인한다. */
export function readAbout(content) {
  const { editUrl, gitlabUrl, install, teams = {}, domains = {}, services = {}, synonyms = [] } = known(readYaml(content, WHERE) ?? {}, 'root', 'the file');
  if (editUrl !== undefined && !isUrl(editUrl)) fail(`${WHERE}: editUrl must start with http:// or https://`);
  if (gitlabUrl !== undefined && !isUrl(gitlabUrl)) fail(`${WHERE}: gitlabUrl must start with http:// or https://`);
  text(install, 'install');
  for (const [name, value] of Object.entries({ teams, domains, services })) if (!isMap(value)) fail(`${WHERE}: ${name} must be a list of names and values`);
  for (const [id, t] of Object.entries(teams)) { known(t, 'team', `teams.${id}`); contacts(t.contacts, `teams.${id}`); links(t.links, `teams.${id}`); }
  for (const [id, d] of Object.entries(domains)) { known(d, 'domain', `domains.${id}`); if (!isText(d.title)) fail(`${WHERE}: domains.${id} needs a title`); text(d.description, `domains.${id}.description`); }
  for (const [id, s] of Object.entries(services)) {
    known(s, 'service', `services.${id}`); text(s.description, `services.${id}.description`);
    if (s.domain !== undefined && !Object.hasOwn(domains, s.domain)) fail(`${WHERE}: services.${id} has a domain that is not under domains: ${s.domain}`);
    contacts(s.contacts, `services.${id}`); links(s.links, `services.${id}`);
  }
  if (!Array.isArray(synonyms) || !synonyms.every((g) => Array.isArray(g) && g.length > 1 && g.every((w) => isText(w) && !/\s/.test(w)))) fail(`${WHERE}: synonyms must be groups of two or more single words, such as [review, rating]`);
  return { editUrl, gitlabUrl, install, teams, domains, services, synonyms };
}

let kept;
/** 파일이 없으면 빈 값을 쓴다. 포털은 저장소의 파일을, 검색은 ojak과 함께 설치된 파일을 읽는다. */
export const about = (file) => (file ? readAbout(existsSync(file) ? readFileSync(file, 'utf8') : '') : (kept ??= about(FILE)));
