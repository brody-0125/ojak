// 코드 생성에 쓰는 프로그램이 이 컴퓨터에 있는지 확인하고, 없으면 설치하는 방법을 알려 준다.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fail } from './fail.js';

const run = promisify(execFile), JAVA = 11;
export const NEED_JAVA = `Install Java ${JAVA} or later. ojak runs OpenAPI Generator with it, for APIs and JSON events.`;
export const NEED_PROTOC = 'Install protoc: brew install protobuf, apt install protobuf-compiler, or python3 -m pip install grpcio-tools.';

/** 설치된 Java의 주 버전. 없으면 undefined */
export async function javaVersion() {
  const { stderr } = await run('java', ['-version']).catch(() => ({ stderr: '' }));
  const [, first, second] = /version "(\d+)(?:\.(\d+))?/.exec(stderr) ?? [];
  return first && Number(first === '1' ? second : first);
}
export const enough = (java) => java >= JAVA;
export async function requireJava() {
  const java = await javaVersion();
  if (!enough(java)) fail(`${java ? `Java ${java} is too old to generate code` : 'Generating code needs Java, and it was not found'}. ${NEED_JAVA}`);
}

/** protoc을 실행하는 명령. 없으면 undefined */
export async function protocCommand() {
  for (const command of [['protoc'], ['python3', '-m', 'grpc_tools.protoc']]) if (await run(command[0], [...command.slice(1), '--version']).then(() => true, () => false)) return command;
}
export const requireProtoc = async () => (await protocCommand()) ?? fail(`Generating code for Protobuf events needs protoc, and it was not found. ${NEED_PROTOC}`);
