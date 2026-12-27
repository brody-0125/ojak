// 검색어로 항목을 찾고 순서를 정하는 규칙. CLI, MCP 서버와 포털이 함께 쓴다.
// 포털은 이 파일을 브라우저에서도 실행하므로, 다른 파일을 가져오지 않는다.

/** 문장으로 적어도 찾도록 낱말 끝의 조사와 어미를 뗀다. 한 글자만 남으면 떼지 않는다. */
const ENDING = /(하는|하기|하고|해서|으로|에서|하다|할|한|을|를|이|가|은|는|의|에|로|와|과)$/;
const stem = (word) => { const short = word.replace(ENDING, ''); return short.length > 1 ? short : word; };
/** 계약의 종류를 가리키는 말. 이름이나 설명에는 잘 나오지 않는다. */
const EVENT = ['event', 'events', 'topic', 'topics', '이벤트', '토픽'];
const GENERIC = new Set([...EVENT, 'api', 'apis', 'contract', 'contracts', '계약']);
/** 읽는다는 뜻의 말. 스펙의 요약에는 "주문 상세", "내 쿠폰"처럼 이 말이 없는 일이 많아, 읽는 API이면 맞은 것으로 본다. */
const READ = ['조회', '가져오기', '불러오기', 'read', 'fetch', 'retrieve', 'lookup'];
const isRead = (word) => READ.includes(stem(word)), reads = (x, word) => isRead(word) && /^(GET \/|Query\.)/.test(x.item.address);
/** "주문 이벤트"처럼 이벤트를 찾는다고 적었으면 이벤트를 먼저 보여 준다. */
const wantsEvent = (words) => words.some((w) => EVENT.includes(stem(w))), isEvent = (x) => x.item.kind === 'event' || x.item.type === 'Event';
/** 붙여 쓴 한글은 띄어쓰기를 무시하고 찾는다. 두 글자 이하는 이어진 두 낱말의 끝과 처음에 우연히 맞기 쉬워 뺀다. */
const joined = (word) => /^\p{Script=Hangul}{3,}$/u.test(word);
const squeeze = (text) => text.toLowerCase().replace(/[\s,._-]+/g, '');

/** 찾을 항목 하나. body는 필드 이름과 설명을 소문자로 돌려주는 함수다. 필요할 때만 부른다. */
export const entry = (item, body, rest = {}) => {
  const name = `${item.id} ${item.name}`.toLowerCase(), head = `${name} ${item.address} ${item.summary}`.toLowerCase();
  return { ...rest, item, name, head, flat: squeeze(head), body };
};

/**
 * 이름, 주소, 요약과 필드 이름, 설명에서 찾는다. 이름과 요약에서 찾은 것이 앞에 온다.
 * synonyms는 뜻이 같은 낱말 묶음의 목록이다. used는 실제로 찾은 낱말이며 동의어도 들어 있다.
 */
export function matching(all, query, synonyms = []) {
  const plain = byWords(all, query, synonyms), called = !plain.found.length || plain.partial ? byAddress(all, query) : [];
  return called.length ? { used: [], found: called, partial: false } : plain;
}
function byWords(all, query, synonyms) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { used: [], found: all.toSorted((a, b) => a.item.id.localeCompare(b.item.id)), partial: false };
  const events = wantsEvent(words), eventsFirst = (list) => (events ? [...list.filter(isEvent), ...list.filter((x) => !isEvent(x))] : list);
  if (events && words.every((w) => GENERIC.has(stem(w)) || isRead(w))) return { used: [], found: all.filter(isEvent).sort((a, b) => a.item.id.localeCompare(b.item.id)), partial: false };
  const groups = synonyms.map((group) => group.map((w) => w.toLowerCase()));
  const same = new Map(), alike = (word) => same.get(word) ?? same.set(word, [...new Set([word, ...groups.filter((g) => g.includes(word)).flat()])]).get(word);
  const reading = words.some((w) => !isRead(w)), written = (x, word) => alike(word).some((w) => x.head.includes(w) || (joined(w) && x.flat.includes(w)));
  const inHead = (x, word) => written(x, word) || (reading && reads(x, word)), inName = (x, word) => alike(word).some((w) => x.name.includes(w));
  const inBody = (x, word) => alike(word).some((w) => x.body().includes(w));
  const hits = (list, x) => list.filter((w) => inHead(x, w)), full = (list) => all.filter((x) => list.every((w) => inHead(x, w)));
  let used = words, found = full(words), partial = false;
  if (!found.length) {
    const stems = [...new Set(words.map(stem))], specific = stems.filter((w) => !GENERIC.has(w) && !(events && isRead(w)));
    used = specific.length ? specific : stems;
    found = full(used);
    if (!found.length) { found = all.filter((x) => used.some((w) => !(reading && isRead(w)) && written(x, w))); partial = found.length > 0; }
  }
  // 맞은 낱말 수가 같으면 요약이 검색어와 가까운 것이 먼저다. "주문 취소"를 찾으면 요약이 "주문 취소"인 API가 맨 앞에 온다.
  const rank = new Map(found.map((x) => {
    const hit = hits(used, x), asked = squeeze(hit.filter((w) => written(x, w)).join('')), summary = squeeze(x.item.summary ?? '');
    return [x, [hit.length * 100 + (events && isEvent(x) ? 50 : 0) + used.filter((w) => inName(x, w)).length, summary.includes(asked) ? asked.length / summary.length : 0]];
  }));
  found.sort((a, b) => rank.get(b)[0] - rank.get(a)[0] || rank.get(b)[1] - rank.get(a)[1] || Number(Boolean(a.item.deprecated)) - Number(Boolean(b.item.deprecated)) || a.item.id.localeCompare(b.item.id));
  const searched = [...new Set(used.flatMap(alike))], listed = new Set(found);
  const inside = all.filter((x) => !listed.has(x) && used.every((w) => inHead(x, w) || inBody(x, w))).map((x) => [x, used.reduce((sum, w) => sum + (inHead(x, w) ? 3 : 1), 0)])
    .sort(([a, m], [b, n]) => n - m || a.item.id.localeCompare(b.item.id)).map(([x]) => x);
  // 모든 낱말이 맞는 것이 필드에 있으면, 일부만 맞는 항목보다 먼저 보여 준다.
  if (inside.length && (partial || !found.length)) return { used: searched, found: [...eventsFirst(inside), ...found], partial: false };
  // 이름과 요약에 맞는 것이 하나도 없으면, 필드나 스펙의 제목에 일부 낱말이 있는 것이라도 보여 준다.
  if (!found.length) {
    const counts = new Map(all.map((x) => [x, used.filter((w) => !(reading && isRead(w)) && inBody(x, w)).length])), some = all.filter((x) => counts.get(x));
    return { used: searched, found: eventsFirst(some.sort((a, b) => counts.get(b) - counts.get(a) || a.item.id.localeCompare(b.item.id))), partial: some.length > 0 };
  }
  return { used: searched, found: partial ? [...found, ...inside] : eventsFirst([...found, ...inside]), partial };
}

/** 뜻이 같은 말 하나가 항목에 맞는 정도. 여러 낱말로 적은 말은 낱말이 모두 있으면 맞는 것으로 본다. "order completed"는 이름 order.completed에, "구매확정"은 요약 "구매 확정"에 맞는다. */
export function closeness(x, term) {
  const stems = term.split(/\s+/).map(stem), events = wantsEvent(stems), specific = stems.filter((w) => !GENERIC.has(w) && !(events && isRead(w)));
  if (events && !specific.length) return isEvent(x) ? 3 : 0;
  // 이벤트를 찾는다고 적었으면 다른 종류는 조금 낮게 본다.
  if (events) return Math.max(0, closeness(x, specific.join(' ')) - (isEvent(x) ? 0 : 0.5));
  const words = specific.length ? specific : stems, flat = squeeze(term);
  const inHead = (w) => x.head.includes(w) || reads(x, w);
  if (x.head.includes(term) || ((words.length > 1 || joined(term)) && x.flat.includes(flat)) || (words.length > 1 && words.every(inHead))) return 3;
  return words.every((w) => (words.length > 1 ? inHead(w) : x.head.includes(w)) || x.body().includes(w)) ? 1 : 0;
}

/** 검색한 낱말이 이름이나 설명에 있는 필드 */
export const matchedFields = (fields, words, most = 8) => [...new Set(fields.filter(([path, description]) => words.some((w) => `${path} ${description}`.toLowerCase().includes(w))).map(([path]) => path))].slice(0, most);

/**
 * 코드에 적힌 주소로 API를 찾는다. 서버 주소와 앞의 경로는 저장소마다 달라 뒤에서부터 맞추고, 스펙의 {id} 자리에는 어떤 값이든 온다.
 * 경로가 가장 길게 맞는 것만 남긴다. /orders/1/items가 /items와도 맞기 때문이다.
 */
function byAddress(all, query) {
  const asked = /^(?:(get|put|post|delete|patch|head|options)\s+)?(\S*\/\S*)$/i.exec(query.trim());
  if (!asked) return [];
  const parts = (path) => path.split('/').filter(Boolean);
  const given = parts(asked[2].replace(/^\w+:\/\/[^/]*/, '').replace(/\?(?!\.).*$|#.*$/, ''));
  const found = all.filter((x) => /^[A-Z]+ \//.test(x.item.address)).flatMap((x) => {
    const [method, path] = x.item.address.split(' '), own = parts(path), tail = given.slice(-own.length);
    if (!own.length || own.length > given.length || (asked[1] && asked[1].toUpperCase() !== method)) return [];
    const same = own.filter((part, i) => part === tail[i]).length;
    return same && own.every((part, i) => part.startsWith('{') || part === tail[i]) ? [{ x, length: own.length, same }] : [];
  });
  const longest = Math.max(...found.map((f) => f.length));
  return found.filter((f) => f.length === longest).sort((a, b) => b.same - a.same || a.x.item.id.localeCompare(b.x.item.id)).map((f) => f.x);
}
