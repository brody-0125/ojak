#!/usr/bin/env node
// 이전 Node.js에서도 이 파일은 읽혀야 필요한 버전을 알릴 수 있다. 그래서 새 버전에만 있는 이름을 직접 가져오지 않는다.
import module from 'node:module';
import { homedir } from 'node:os';
const NODE = '22.23.4';
const [major, minor, patch] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && (minor < 23 || (minor === 23 && patch < 4)))) {
  console.error(`ojak needs Node.js ${NODE} or later, and this is ${process.versions.node} (${process.execPath}). Switch the version, for example with nvm use ${NODE}, or install a newer Node.js`);
  process.exit(2);
}
module.enableCompileCache?.(`${process.env.XDG_CACHE_HOME || homedir() + '/.cache'}/ojak/node`);
try { await import('./main.js'); } catch (e) {
  // 설정 파일과 환경 변수는 명령을 읽기 전에 확인한다. 사용자가 고칠 오류는 메시지만 보인다.
  if (!e.expected) throw e;
  console.error(e.message);
  process.exitCode = 2;
}
