// 잘못 적은 이름과 가까운 이름을 찾는다.

/** 두 낱말에서 바꾸거나 넣거나 빼거나, 이웃한 것끼리 자리를 바꿔야 하는 글자 수 */
export function distance(a, b) {
  const rows = [[...Array(b.length + 1).keys()]];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, rows[i - 1][j] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], rows[i - 2][j - 2] + 1);
    }
    rows.push(row);
  }
  return rows[a.length][b.length];
}

/** 글자가 조금 다른 이름을 먼저, 없으면 적은 낱말로 시작하는 이름을 찾는다. 다른 이름을 권하지 않도록 짧은 이름은 한 글자까지만 다르게 본다. */
export function nearest(word, known) {
  // 비교 시간은 글자 수에 비례해 늘어난다. 이름보다 훨씬 긴 값은 오타가 아니다.
  if (word.length > 200) return undefined;
  const asked = word.toLowerCase(), limit = asked.length < 5 ? 1 : Math.max(2, Math.floor(asked.length / 5));
  const [best] = known.map((name) => [name, distance(asked, name.toLowerCase())]).filter(([, d]) => d <= limit).sort((a, b) => a[1] - b[1]);
  return best?.[0] ?? (asked.length > 2 ? known.find((name) => name.toLowerCase().startsWith(`${asked}-`)) : undefined);
}
export const didYouMean = (word, known) => { const near = nearest(word, known); return near ? ` Did you mean ${near}?` : ''; };

/** 연동을 더할 때 쓰는 catalog-api도 계약의 이름으로 받는다. */
export const contractId = (name) => name.replace(/-api$/, '-openapi');
