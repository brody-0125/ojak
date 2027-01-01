// 포털 서버가 화면에 넘기는 데이터의 모양. platform/lib/portal.js가 만든다.
export type Schema = Record<string, any>;
export type Fields = string[] | 'all' | null;
export type Use = { service: string; fields: Fields; purpose?: string };

/** 바로 앞 버전과 견주어 바뀐 것. part는 바뀐 필드가 있는 곳이다. */
export type VersionChange = {
  version: string;
  at: string;
  kind: 'Added' | 'Changed';
  /** 앞 버전으로 만든 코드가 그대로 동작하지 않을 수 있는 변경 */
  breaking: boolean;
  details: {
    part: 'parameter' | 'request' | 'response' | 'body';
    kind: 'Added' | 'Changed' | 'Removed';
    path: string;
    /** 바뀐 항목(description, enum 등)의 이전 값과 새 값 */
    values?: { name: string; before?: string; after?: string }[];
  }[];
};

/** GitLab 사용자 이름이나 이메일. url은 GitLab 프로필의 주소이고, GitLab의 주소를 적지 않았으면 null이다. */
export type Contact = { user: string; url: string | null } | { email: string };
export type Link = { title: string; url: string };

export type Parameter = { name: string; in: string; required: boolean; description?: string; schema?: Schema };
export type MockCall = {
  base: string;
  method: string;
  path: string;
  params: { name: string; in: string; required: boolean; value: string }[];
  /** 모의 서버에서 골라 받을 수 있는 응답. 첫 번째가 고르지 않았을 때의 응답이다. */
  responses: { status: number; description?: string }[];
  body?: string;
};
export type Api = {
  id: string;
  service: string;
  operation: string;
  method: string;
  path: string;
  summary: string;
  description?: string;
  team?: string;
  callers: string[] | null;
  mock: MockCall;
  personal: boolean;
  deprecated: boolean;
  /** 명세만 합의하고 아직 구현하지 않은 API(x-draft) */
  draft: boolean;
  /** 서비스 키가 필요해 브라우저 앱에서 호출할 수 없는 API */
  serverOnly: boolean;
  /** 사용한다고 선언할 수 있는 응답 필드의 경로 */
  fields: string[];
  parameters: Parameter[];
  request?: Schema;
  responses: { status: string; description?: string; schema?: Schema }[];
  users: Use[];
  changes: VersionChange[];
};

/** GraphQL의 조회나 변경 항목 하나. 필드는 서비스마다 가진 쿼리 파일에서 찾은 것이다. */
export type Query = {
  id: string;
  service: string;
  operation: string;
  type: 'query' | 'mutation' | 'subscription';
  description?: string;
  deprecated: boolean;
  returns: string;
  team?: string;
  args: { name: string; type: string; required: boolean; description?: string }[];
  users: Use[];
};

export type Event = {
  id: string;
  owner: string;
  team?: string;
  purpose?: string;
  key: string;
  privacy: string;
  format: string;
  version: string | null;
  partitions: number;
  days: number;
  /** Segment age threshold in milliseconds. Older snapshots omit this field. */
  segmentRetention?: number | 'compact-only';
  compression: string;
  personal: string[];
  schema: Schema;
  source: string;
  subscribers: Use[];
  /** 사용한다고 선언할 수 있는 필드의 경로 */
  fields: string[];
  changes: VersionChange[];
};

export type Spec = { type: 'openapi' | 'asyncapi' | 'graphql'; name: string; file: string; content: string };
export type TestTarget = {
  base: string;
  latest?: { version: string; at: string };
  realmUrl: string;
  title: string;
  version: string;
  endpoint: string;
  /** 요청에 넣을 값을 묻는 파라미터. value는 명세의 예시다. */
  params: { name: string; value: string }[];
  operations: { name: string; label: string; keyHeaders: string[]; token: boolean }[];
};
export type Service = {
  id: string;
  title: string;
  team?: string;
  language?: string;
  recorded: boolean;
  calls: string[];
  test: TestTarget | null;
  offers: boolean;
  specs: Spec[];
  domain: string | null;
  description: string | null;
  links: Link[];
  /** 따로 적지 않았으면 소유 팀의 담당자 */
  contacts: Contact[];
};

export type Change = { kind: 'Added' | 'Changed' | 'Removed'; id: string; summary: string };
export type Proposal = {
  name: string;
  contract: string;
  service: string;
  revision: number;
  at: string;
  url?: string;
  mock?: string;
  merged: boolean;
  changes: Change[];
  broken: boolean;
};

export type GapKind =
  | 'serviceWithoutTeam'
  | 'serviceWithoutDescription'
  | 'serviceWithoutDomain'
  | 'serviceWithoutDeployment'
  | 'operationWithoutCaller'
  | 'eventWithoutSubscriber';
export type Gap = { kind: GapKind; id: string; team?: string };

/** 검색 색인의 항목. 화면의 주소(href)는 pages/search.json.ts가 더한다. */
export type Found = {
  type: 'API' | 'Event' | 'GraphQL' | 'Service' | 'Team';
  ref: string;
  id: string;
  name: string;
  address: string;
  summary: string;
  service?: string;
  team?: string;
  domain?: string;
  approval?: boolean;
  draft?: boolean;
  personal?: boolean;
  fields: [string, string][];
  text: string;
};

export type Domain = { title: string; description?: string };
export type Data = {
  addresses: { realmUrl: string; mocks: string };
  services: Service[];
  apis: Api[];
  graphql: Query[];
  events: Event[];
  teams: string[];
  teamInfo: Record<string, { contacts: Contact[]; links: Link[] }>;
  domains: Record<string, Domain>;
  editUrl: string | null;
  /** ojak을 설치하는 명령 */
  install: string | null;
  proposals: Proposal[];
  gaps: Gap[];
  search: { items: Found[]; synonyms: string[][] };
  sync?: { checkedAt: string; changedAt: string; stale: boolean };
};
