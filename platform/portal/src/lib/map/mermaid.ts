// 화면에 그린 맵을 Mermaid 글로 바꾼다.
import type { Graph, Node } from './graph';

/** 글을 Mermaid의 따옴표 안에 넣는다. 스펙에 적힌 글이 문법으로 읽히지 않게 한다. */
const quoted = (text: string) => `"${text.replace(/[#&"<>`\\]/g, (c) => `#${c.charCodeAt(0)};`).replace(/\s+/g, ' ')}"`;
export function mermaid({ nodes, lines }: Graph, titles: Record<string, string> = {}) {
  const ids = new Map(nodes.map((n, i) => [n.id, `n${i}`])),
    groups = [...new Set(nodes.map((n) => n.group))];
  const box = (n: Node) => {
    const text = quoted(n.shape === 'api' || n.shape === 'graphql' ? `${n.name} (${n.id})` : n.name);
    return `${ids.get(n.id)}${n.shape === 'event' ? `([${text}])` : n.shape === 'api' ? `[[${text}]]` : n.shape === 'graphql' ? `{{${text}}}` : `[${text}]`}`;
  };
  return [
    'flowchart LR',
    ...groups.flatMap((g, i) => {
      const inside = nodes.filter((n) => n.group === g).map(box);
      return g
        ? [`  subgraph g${i}[${quoted(titles[g] ?? g)}]`, ...inside.map((x) => `    ${x}`), '  end']
        : inside.map((x) => `  ${x}`);
    }),
    ...lines.map(
      (l) =>
        `  ${ids.get(l.from)} ${l.kind === 'api' ? '-->' : l.kind === 'graphql' ? '-->|GraphQL|' : '-.->'} ${ids.get(l.to)}`,
    ),
    '',
  ].join('\n');
}
