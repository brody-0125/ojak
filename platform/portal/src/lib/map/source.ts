// 맵이 쓰는 데이터. 서버는 언어와 관계없는 값(/map.json)을 한 번만 만들고, 카드와 옆 칸에 적을 글은 보는 사람의 언어로 여기서 붙인다.
import type { Translate } from '@/i18n/translate';
import type { Event, Fields } from '@/lib/catalog/types';
import { retentionText } from '../catalog/retention.ts';
import type { Data, Message, Service } from './graph';

type Common = {
  id: string;
  name: string;
  href: string;
  owner: string;
  personal: boolean;
  deprecated: boolean;
  users: { service: string; fields: number | 'all' | null; purpose?: string }[];
};
export type SourceMessage = Common &
  (
    | { kind: 'api'; method: string; path: string; operation: string; approval: boolean; draft: boolean }
    | { kind: 'graphql'; type: string; description?: string; args: string; returns: string }
    | {
        kind: 'event';
        purpose?: string;
        format: string;
        version: string | null;
        key: string;
        partitions: number;
        days: number;
        segmentRetention?: Event['segmentRetention'];
        privacy: string;
        personalFields: string[];
      }
  );
export type MapSource = { services: Service[]; domains: Record<string, string>; messages: SourceMessage[] };

/** 화면에 보낼 때 필드는 이름 대신 수만 보낸다. */
export const fieldCount = (fields: Fields) => (Array.isArray(fields) ? fields.length : fields);

const FORMAT: Record<string, string> = { JSON: 'JSON', PROTOBUF: 'Protobuf' };

const access = ({ approval, draft }: { approval: boolean; draft: boolean }, t: Translate) =>
  [draft && t('mapPanel.draft'), approval && t('mapPanel.approval')].filter(Boolean).join(', ') || t('mapPanel.ready');

function describe(m: SourceMessage, t: Translate): Pick<Message, 'type' | 'head' | 'facts'> {
  if (m.kind === 'api')
    return {
      type: t('mapPanel.rest'),
      head: `REST  ${m.method} ${m.path}`,
      facts: [
        [t('mapPanel.request'), `${m.method} ${m.path}`],
        [t('mapPanel.operation'), m.operation],
        [t('mapPanel.access'), access(m, t)],
        [t('mapPanel.personalData'), t(m.personal ? 'mapPanel.yes' : 'common.none')],
      ],
    };
  if (m.kind === 'graphql')
    return {
      type: t('mapPanel.graphqlOperation', { type: m.type }),
      head: `GraphQL  ${m.type}`,
      // GraphQL 스키마에는 호출 권한과 개인정보를 적는 곳이 없다. 없다고 적으면 확인한 것으로 읽히므로 선언하지 않았다고 적는다.
      facts: [
        ...(m.description ? [[t('common.description'), m.description] as [string, string]] : []),
        [t('mapPanel.arguments'), m.args || t('common.none')],
        [t('mapPanel.returns'), m.returns],
        [t('mapPanel.access'), t('mapPanel.notDeclared')],
        [t('mapPanel.personalData'), t('mapPanel.notDeclared')],
      ],
    };
  const format = FORMAT[m.format] ?? m.format;
  const levels: Record<string, string> = {
    none: t('common.none'),
    indirect: t('mapPanel.indirect'),
    direct: t('mapPanel.yes'),
  };
  const level = levels[m.privacy] ?? m.privacy;
  return {
    type: t('mapPanel.event'),
    head: `${t('mapPanel.event')}  ${format}`,
    facts: [
      [t('common.purpose'), m.purpose ?? '-'],
      [t('mapPanel.format'), format],
      [t('mapPanel.version'), m.version ?? '-'],
      [t('event.key'), m.key],
      [t('event.partitions'), String(m.partitions)],
      [t('event.retention'), retentionText(m, t)],
      [t('mapPanel.personalData'), m.personalFields.length ? `${level} (${m.personalFields.join(', ')})` : level],
    ],
  };
}

const about = (m: SourceMessage) => (m.kind === 'event' ? m.purpose : m.kind === 'graphql' ? m.description : undefined);

export const labelled = (source: MapSource, t: Translate): Data => ({
  services: source.services,
  domains: source.domains,
  messages: source.messages.map((m) => ({
    id: m.id,
    kind: m.kind,
    name: m.name,
    href: m.href,
    owner: m.owner,
    personal: m.personal,
    deprecated: m.deprecated,
    about: about(m),
    operation: m.kind === 'graphql' ? m.type : undefined,
    users: m.users.map(({ service, fields, purpose }) => ({
      service,
      purpose,
      fields:
        typeof fields === 'number'
          ? t('common.fieldCount', { count: fields })
          : t(fields ? 'common.allFields' : 'common.fieldsNotDeclared'),
    })),
    ...describe(m, t),
  })),
});
