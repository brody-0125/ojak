// Protobuf 이벤트의 코드를 protoc으로 만든다.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CACHE } from './cache.js';
import { fail } from './fail.js';
import { requireProtoc } from './tools.js';

const run = promisify(execFile);
const PROTOC_GEN_GO = '1.36.12';

async function protoc(cwd, args, path) {
  const [command, ...prefix] = await requireProtoc();
  await run(command, [...prefix, '-I', cwd, ...args], { env: { ...process.env, PATH: `${path}:${process.env.PATH}` } });
}
/** protoc-gen-go가 있는 폴더. 실행 파일이라 OS와 CPU마다 따로 둔다. */
async function protocGenGo() {
  const bin = `${CACHE}/bin/${process.platform}-${process.arch}`;
  const module = `google.golang.org/protobuf/cmd/protoc-gen-go@v${PROTOC_GEN_GO}`;
  if (!existsSync(`${bin}/protoc-gen-go`)) await run('go', ['install', module], { env: { ...process.env, GOBIN: bin } }).catch((e) => fail(`Could not install the Protobuf generator for Go: ${module}\n${(e.stderr || e.message).trim().split('\n')[0]}\nCheck that Go is installed. Set a proxy or mirror with the GOPROXY environment variable`));
  return bin;
}
export async function protocGo(cwd, out, protos) {
  const bin = await protocGenGo();
  // Go의 패키지는 서비스와 주 버전마다 하나다. 예: wms/wmsv1
  await protoc(cwd, [`--go_out=${out}`, ...protos.map((t) => `--go_opt=M${t.file}=${t.module}`), ...protos.map((t) => t.file)], bin);
}
export const protocTs = (cwd, out, protos) => protoc(cwd, [`--es_out=${out}`, '--es_opt=target=ts,import_extension=ts,erasable_syntax=true', ...protos.map((t) => t.file)], fileURLToPath(new URL('../node_modules/.bin', import.meta.url)));
