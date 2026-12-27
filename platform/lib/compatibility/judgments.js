// 의미 변경에 대한 에이전트의 판단을 정적 결과에 붙인다. 형식과 근거가 있는지만 본다. 내용이 맞는지는 확인하지 않으며 판정과 종료 코드를 바꾸지 않는다.
import { readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { z } from 'zod';

const NEEDS_EVIDENCE = ['not-affected', 'affected', 'passes-on'];
const line = z.string().min(1).max(1000);
const Judgment = z.strictObject({
  change: line, service: line.optional(), verdict: z.enum(['wording-only', ...NEEDS_EVIDENCE, 'unclear']), reason: line, next: line.optional(),
  evidence: z.array(z.strictObject({ file: line, line: z.number().int().min(1) })).max(20).optional(),
}).superRefine((j, context) => {
  const say = (message) => context.addIssue({ code: 'custom', message });
  if (j.verdict === 'wording-only' && j.service) say('wording-only applies to the whole change, so do not give service');
  if (j.verdict !== 'wording-only' && !j.service) say(`${j.verdict} needs service`);
  if (NEEDS_EVIDENCE.includes(j.verdict) && !j.evidence?.length) say(`${j.verdict} needs evidence (file and line)`);
});
const File = z.strictObject({ version: z.literal(1), judgments: z.array(Judgment).max(2000) });

const fail = (message) => { throw Object.assign(new Error(message), { expected: true }); };

export function readJudgments(path) {
  let data;
  try { data = JSON.parse(readFileSync(path, 'utf8')); } catch (error) { fail(`Cannot read the judgment file ${path}: ${error.message.split('\n')[0]}`); }
  const read = File.safeParse(data);
  if (!read.success) fail(`The judgment file ${path} is not valid: ${read.error.issues.slice(0, 5).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return read.data.judgments;
}

/** 그 서비스의 코드가 이 저장소에 있으면 파일과 줄이 있는지 본다. */
function checked(catalog, service, evidence = []) {
  const project = service && catalog.local(service);
  if (!evidence.length) return undefined;
  if (!project) return 'not checked, the code is in another repository';
  const root = resolve(catalog.root, dirname(project.file));
  const found = evidence.every((e) => {
    const file = resolve(root, e.file);
    if (!file.startsWith(`${root}${sep}`)) return false;
    try { return readFileSync(file, 'utf8').split('\n').length >= e.line; } catch { return false; }
  });
  return found ? 'found' : 'not found';
}

/** changed의 의미 변경에 judgments를 붙이고, 지금 결과에 맞는 곳이 없는 지난 판단을 돌려준다. */
export function applyJudgments(catalog, changed, judgments) {
  const stale = [];
  for (const j of judgments) {
    const contract = changed.find((c) => c.meaningChanges?.some((m) => m.key === j.change));
    if (!contract || (j.service && !contract.users.some((u) => u.name === j.service && u.meaningChanges?.includes(j.change)))) { stale.push(j); continue; }
    const change = contract.meaningChanges.find((m) => m.key === j.change), { change: _, evidence, ...rest } = j, state = checked(catalog, j.service, evidence);
    (change.judgments ??= []).push({ ...rest, ...(evidence && { evidence }), ...(state && { checked: state }) });
  }
  return stale;
}
