/** 글을 정한 너비에서 자른다. 한글과 한자는 로마자보다 넓다. */
export function shorten(value: string, most: number) {
  let width = 0;
  let end = 0;
  for (const letter of value) {
    width += letter.charCodeAt(0) > 0x2e80 ? 1.75 : 1;
    if (width > most) return `${value.slice(0, end)}…`;
    end += letter.length;
  }
  return value;
}
/** 이벤트 이름은 끝에 버전이 있으므로 가운데를 줄인다. */
export function shortenEvent(value: string, most: number) {
  const version = /\.([^.]+)$/.exec(value)?.[1] ?? '';
  return value.length > most && version.length < 8
    ? `${value.slice(0, Math.floor(most) - version.length - 1)}…${version}`
    : shorten(value, most);
}
