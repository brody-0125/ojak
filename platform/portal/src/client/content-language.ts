// 스펙에 적힌 이름과 설명은 화면의 언어와 다를 수 있다. 화면 읽기 프로그램이 그 언어로 읽도록 lang을 붙인다.
// 낱말만으로 언어를 알 수 있는 것만 다룬다. 라틴 문자는 여러 언어가 쓰므로, 다른 글자 없이 이어진 문장일 때만 영어로 본다.
const page = document.documentElement.lang;
const SCRIPTS: [string, RegExp][] = [
  ['ko', /\p{Script=Hangul}/u],
  ['ja', /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
];
const SENTENCE = /^[^\p{L}]*\p{Script=Latin}+(?:[\s,.;:()'"-]+\p{Script=Latin}+){4}/u;
const SKIP = 'code, pre, script, style, textarea, [lang]:not(html)';

function languageOf(text: string) {
  const found = SCRIPTS.find(([, letters]) => letters.test(text))?.[0];
  return found ?? (SENTENCE.test(text) ? 'en' : undefined);
}

function mark(root: Node) {
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text = texts.nextNode(); text; text = texts.nextNode()) {
    const at = text.parentElement;
    if (!at || at.closest(SKIP)) continue;
    const language = languageOf(text.textContent!);
    if (language && language !== page) at.lang = language;
  }
}

mark(document.body);
// 맵과 검색 결과는 브라우저가 나중에 그린다.
new MutationObserver((changes) => {
  for (const { addedNodes } of changes)
    for (const node of addedNodes) if (node.nodeType === Node.ELEMENT_NODE) mark(node);
}).observe(document.body, { childList: true, subtree: true });
