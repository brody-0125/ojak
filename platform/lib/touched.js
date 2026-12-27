// 커밋하지 않은 변경이 있는 서비스를 찾는다. ojak check가 지금 작업과 상관없는 알림을 줄일 때 쓴다.
import { execFileSync } from 'node:child_process';
import { overlayOf } from './overlay.js';

/** 변경한 파일. 저장소의 맨 위 폴더를 기준으로 적는다. Git을 쓸 수 없으면 비어 있다. */
function changedFiles(root) {
  try {
    return execFileSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 })
      .split('\0').filter(Boolean).map((line) => line.slice(3));
  } catch { return []; }
}

/** 자기 폴더의 파일이나 자기 스펙을 고친 서비스의 이름 */
export function touched(catalog, projects, files = changedFiles(catalog.root)) {
  const specs = new Set(catalog.own.filter((c) => [c.file, overlayOf(c.file)].some((f) => files.includes(`specs/${f}`))).map((c) => c.owner));
  // 서비스 폴더 안에 다른 서비스가 있으면 가장 가까운 서비스의 파일로 본다.
  const owners = files.map((file) => projects.filter((p) => p.dir === '.' || file.startsWith(`${p.dir}/`)).sort((a, b) => b.dir.length - a.dir.length)[0]?.name);
  return new Set([...specs, ...owners].filter(Boolean));
}
