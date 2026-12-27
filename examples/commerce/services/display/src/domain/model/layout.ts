import type { Client, Platform } from './page.ts';

/** 백오피스가 편집하는 화면 구성. 가격처럼 자주 바뀌는 값은 넣지 않는다. */
export type Layout = { slug: string; title: string; version: number; sections: SectionConfig[] };

type Audience = { id: string; platforms?: Platform[]; minAppVersion?: string };
export type ProductSource = { productIds: string[] } | { categoryId: string; limit: number };
export type SectionConfig = Audience & (
  | { type: 'HERO_BANNER'; imageUrl: string; altText: string; url?: string }
  | { type: 'PRODUCT_CAROUSEL'; heading: string; source: ProductSource }
  | { type: 'PRODUCT_DETAIL' }
  | { type: 'REVIEW_SUMMARY' }
);
export type SectionType = SectionConfig['type'];

export class DisplayError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** 각 섹션을 그릴 수 있는 첫 앱 버전. 웹은 항상 최신이라 확인하지 않는다. */
const FIRST_APP_VERSION: Record<SectionType, string> = {
  HERO_BANNER: '1.0.0', PRODUCT_CAROUSEL: '1.0.0', PRODUCT_DETAIL: '1.0.0', REVIEW_SUMMARY: '2.0.0',
};

export function visibleTo(client: Client, section: SectionConfig): boolean {
  if (section.platforms && !section.platforms.includes(client.platform)) return false;
  if (client.platform === 'WEB') return true;
  return [FIRST_APP_VERSION[section.type], section.minAppVersion ?? '0'].every((min) => compareVersions(client.appVersion, min) >= 0);
}

export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('.').map((n) => Number.parseInt(n, 10) || 0));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 게시한 뒤에 화면이 깨지지 않도록 저장할 때 검사한다. */
export function parseSections(json: string): SectionConfig[] {
  const fail = (reason: string): never => { throw new DisplayError('INVALID_SECTIONS', reason); };
  let value: unknown;
  try { value = JSON.parse(json); } catch { fail('JSON 형식이 아닙니다.'); }
  if (!Array.isArray(value)) return fail('섹션 목록이 배열이 아닙니다.');
  const ids = new Set<string>();
  for (const s of value) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string') return fail('섹션에는 문자열 id가 필요합니다.');
    if (ids.has(s.id)) return fail(`섹션 id가 겹칩니다: ${s.id}`);
    ids.add(s.id);
    if (!Object.hasOwn(FIRST_APP_VERSION, s.type)) return fail(`모르는 섹션입니다: ${s.type}`);
    if (s.type === 'HERO_BANNER' && !(typeof s.imageUrl === 'string' && typeof s.altText === 'string')) return fail(`${s.id}: imageUrl과 altText가 필요합니다.`);
    if (s.type === 'PRODUCT_CAROUSEL' && !(typeof s.heading === 'string' && validSource(s.source))) return fail(`${s.id}: heading과 source가 필요합니다.`);
  }
  return value as SectionConfig[];
}

function validSource(source: any): boolean {
  if (Array.isArray(source?.productIds)) return source.productIds.length <= 20 && source.productIds.every((id: unknown) => typeof id === 'string');
  return typeof source?.categoryId === 'string' && Number.isInteger(source.limit) && source.limit > 0 && source.limit <= 20;
}
