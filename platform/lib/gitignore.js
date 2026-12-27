// 생성한 파일이 .gitignore에 걸리면 커밋에서 빠진다. 개발자의 컴퓨터에는 파일이 있어 CI에서만 실패하므로 미리 찾는다.
import { execFile } from 'node:child_process';
import { posix } from 'node:path';

/** Git이 무시하는 파일과 그 규칙. 이미 커밋한 파일은 무시되지 않는다. Git을 쓸 수 없으면 비어 있다. */
function ignoredFiles(root, files) {
  if (!files.length) return Promise.resolve([]);
  return new Promise((done) => {
    const git = execFile('git', ['check-ignore', '-v', '-z', '--stdin'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }, (error, stdout) => {
      if (error) return done([]);
      const fields = stdout.split('\0'), found = [];
      for (let i = 0; i + 3 < fields.length; i += 4) found.push({ source: fields[i], line: fields[i + 1], pattern: fields[i + 2], file: fields[i + 3] });
      done(found);
    });
    git.stdin.on('error', () => {}).end(files.join('\0')); // Git 저장소가 아니면 읽기 전에 끝난다.
  });
}

/** 무시되는 생성 파일을 규칙마다 한 줄로 적는다. files는 그 파일의 경로다. 경로는 서비스 폴더를 기준으로 한다. */
function describe(p, found) {
  const own = (file) => posix.relative(p.dir, file);
  const messages = [...Map.groupBy(found, (x) => `${x.source}:${x.line}`).values()].map((all) => {
    const { source, line, pattern, file } = all[0];
    return `Git ignores ${all.length} file(s) that ojak wrote, such as ${own(file)}, because of the pattern ${pattern} (${source} line ${line}). They are missing from commits, so ojak check fails in CI. Narrow the pattern${/^[\w.-]+\/?$/.test(pattern) ? `, for example to /${pattern}` : ''}, or add an exception for that folder after it`;
  });
  return { files: new Set(found.map((x) => own(x.file))), messages };
}
const pathOf = (p, file) => posix.join(p.dir, file);

/** 방금 만든 파일 가운데 Git이 무시하는 것 */
export async function ignoredByGit(root, p, files) {
  return describe(p, await ignoredFiles(root, files.map((f) => pathOf(p, f)))).messages;
}

const checked = new WeakMap();
/** 잠금 파일에 적힌 파일 가운데 Git이 무시하는 것. Git은 색인을 읽는 데 시간이 걸리므로 저장소의 모든 서비스를 한 번에 확인한다. */
export async function ignoredOutput(catalog, p) {
  // 저장소 밖의 경로가 하나라도 있으면 Git이 전체를 거절하므로 뺀다.
  const all = () => catalog.projects.filter((x) => x.lock).flatMap((x) => ['ojak.lock.json', ...Object.keys(x.lock.files)].map((f) => pathOf(x, f))).filter((f) => !f.startsWith('../'));
  if (!checked.has(catalog)) checked.set(catalog, ignoredFiles(catalog.root, all()));
  const mine = new Set(['ojak.lock.json', ...Object.keys(p.lock.files)].map((f) => pathOf(p, f)));
  return describe(p, (await checked.get(catalog)).filter((x) => mine.has(x.file)));
}
