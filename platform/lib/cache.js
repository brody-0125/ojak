// 내려받거나 빌드한 도구와 계약 사본을 두는 곳. 설치 폴더는 읽기 전용일 수 있어 사용자의 캐시에 둔다.
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CACHE = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'ojak');
