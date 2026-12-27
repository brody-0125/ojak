// 정규식에 맞는 글자를 하나 만든다. 정규식을 실행하지 않으므로 오래 걸리는 정규식에도 바로 답한다.
const CLASSES = { d: '0', w: 'a', s: ' ', D: 'a', W: '-', S: 'a', t: '\t', n: '\n', r: '\r', f: '\f', v: '\v', 0: '\0' };
const PRINTABLE = [...'a0A-_ .', ...Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)), '\uAC00'], LIMIT = 1000;
const inClass = { d: /\d/, w: /\w/, s: /\s/, D: /\D/, W: /\W/, S: /\S/ };

/** 앞뒤를 보는 조건이나 앞에서 찾은 글자를 다시 쓰는 표현처럼 다루지 않는 문법이면 undefined다. */
export function textFor(pattern, { minLength = 0, maxLength = Infinity } = {}) {
  let at, more;
  const unsupported = () => { throw new SyntaxError(pattern); };
  const escaped = () => {
    const c = pattern[at++];
    if (c === 'u' || c === 'x') { const digits = pattern.slice(at, at + (c === 'u' ? 4 : 2)); if (!/^[\da-f]+$/i.test(digits)) unsupported(); at += digits.length; return String.fromCharCode(parseInt(digits, 16)); }
    if (/[1-9kpPcbB]/.test(c ?? 'k')) unsupported();
    return c;
  };
  function set() {
    const not = pattern[at] === '^', ranges = [];
    if (not) at++;
    while (pattern[at] !== ']') {
      if (at >= pattern.length) unsupported();
      let from = pattern[at++], kind;
      if (from === '\\') { const c = escaped(); if (inClass[c]) kind = c; else from = CLASSES[c] ?? c; }
      if (kind) { ranges.push(kind); continue; }
      if (pattern[at] !== '-' || pattern[at + 1] === ']') { ranges.push([from, from]); continue; }
      at++;
      let to = pattern[at++];
      if (to === '\\') { const c = escaped(); to = CLASSES[c] ?? c; }
      ranges.push([from, to]);
    }
    at++;
    if (!not) return ranges.length ? (typeof ranges[0] === 'string' ? CLASSES[ranges[0]] : ranges[0][0]) : unsupported();
    return PRINTABLE.find((c) => !ranges.some((r) => (typeof r === 'string' ? inClass[r].test(c) : c >= r[0] && c <= r[1]))) ?? unsupported();
  }
  function one() {
    const c = pattern[at++];
    if (c === '[') return set();
    if (c === '.') return 'a';
    if (c === '\\') { const e = escaped(); return CLASSES[e] ?? e; }
    if (c !== '(') return c;
    if (pattern[at] === '?') { const named = /^\?(?::|<\w+>)/.exec(pattern.slice(at)); if (!named) unsupported(); at += named[0].length; }
    const text = either();
    if (pattern[at++] !== ')') unsupported();
    return text;
  }
  function sequence() {
    let text = '';
    while (at < pattern.length && pattern[at] !== '|' && pattern[at] !== ')') {
      if (pattern[at] === '^' || pattern[at] === '$') { at++; continue; }
      const piece = one(), times = /^(?:[*+?]|\{(\d+)(,?)(\d*)\})\??/.exec(pattern.slice(at));
      let least = 1, most = 1;
      if (times) {
        at += times[0].length;
        [least, most] = { '*': [0, Infinity], '+': [1, Infinity], '?': [0, 1] }[times[0][0]] ?? [Number(times[1]), times[3] ? Number(times[3]) : times[2] ? Infinity : Number(times[1])];
      }
      // 길이가 모자라면 더 반복할 수 있는 앞자리부터 늘린다.
      const extra = piece ? Math.min(most - least, Math.ceil(more / piece.length)) : 0;
      more -= extra * piece.length;
      if ((least + extra) * piece.length + text.length > LIMIT) unsupported();
      text += piece.repeat(least + extra);
    }
    return text;
  }
  function either() {
    const first = sequence(), left = more;
    while (pattern[at] === '|') { at++; more = 0; sequence(); more = left; }
    return first;
  }
  const make = (extra) => { at = 0; more = extra; const text = either(); return at < pattern.length ? unsupported() : text; };
  try {
    const short = make(0), text = short.length < minLength ? make(minLength - short.length) : short;
    return text.length >= minLength && text.length <= maxLength ? text : undefined;
  } catch (e) { if (e instanceof SyntaxError) return undefined; throw e; }
}
