import { readFileSync } from 'node:fs';

/** ojak의 버전. 명령, MCP 서버, ojak.lock.json이 같은 값을 쓴다. */
export const { version: VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const numbers = (version) => version.split(/[.-]/).slice(0, 3).map(Number);
/** a가 b보다 새 버전인지 */
export const newer = (a, b) => { const [x, y] = [numbers(a), numbers(b)], i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; };
