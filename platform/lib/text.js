// 저장소의 글 파일 읽기
import { readFileSync } from 'node:fs';

/** Windows의 Git은 파일을 받을 때 줄바꿈을 CRLF로 바꾼다. 그대로 비교하면 모든 스펙이 바뀐 것으로 보이므로 LF로 맞춘다. 파일 맨 앞의 BOM도 편집기가 넣은 것이라 뺀다. */
export const readText = (path) => readFileSync(path, 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');

/** 병합하다 남은 표시가 있는 첫 줄. 없으면 0 */
export const markerLine = (text) => text.split('\n').findIndex((l) => /^(<{7}|>{7})( |$)/.test(l)) + 1;
export const MARKERS = 'This file still has merge conflict markers. Keep the lines you need from both branches, and delete the lines that start with <<<<<<<, ======= and >>>>>>>';

/** 읽지 못한 파일에서 고칠 곳. 병합하다 남은 표시는 파서의 오류로는 알아보기 어려워 따로 알린다. */
export function unreadable(file, text, line, message) {
  const at = markerLine(text);
  return at ? `${file}:${at} ${MARKERS}` : `${file}${line ? `:${line}` : ':'} ${message}`;
}
