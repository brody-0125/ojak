// 에이전트가 읽는 목차. 읽는 사람의 언어와 관계없이 영어로 적는다.
import { link } from '@/lib/catalog/links';
import { catalog } from '@/lib/catalog/store';

const oneLine = (value?: string) =>
  String(value ?? '')
    .replace(/[\s[\]]+/g, ' ')
    .trim();
type Row = { name: string; href: string; about?: string };
const list = (title: string, rows: Row[]) => {
  const lines = rows.map(
    ({ name, href, about }) => `- [${oneLine(name)}](${href})${about ? `: ${oneLine(about)}` : ''}`,
  );
  return `## ${title}\n\n${lines.join('\n')}\n`;
};

export const GET = () => {
  const { services, apis, events } = catalog;
  const specs = services.flatMap((s) => s.specs);
  return new Response(
    [
      '# Ojak\n\nAPIs and events of our services and who uses them.\n',
      list(
        'Services',
        services.map((s) => ({ name: s.id, href: link.service(s.id), about: s.title })),
      ),
      list(
        'APIs',
        apis.map((a) => ({ name: a.id, href: link.api(a.id), about: a.summary })),
      ),
      list(
        'Events',
        events.map((e) => ({ name: e.id, href: link.event(e.id), about: e.purpose })),
      ),
      list(
        'Specs',
        specs.map(({ file }) => ({ name: file, href: link.specFile(file) })),
      ),
    ].join('\n'),
  );
};
