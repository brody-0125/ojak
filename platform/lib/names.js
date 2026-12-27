// 토픽 이름은 <접두사><서비스>.<이벤트>.v<주 버전>이다. 접두사는 policy.yaml에 적는다. 이름을 만들거나 나누는 규칙은 여기에만 둔다.
import { policy } from './policy.js';

export const PREFIX = policy.topicPrefix;
/** Protobuf와 Java의 패키지가 시작하는 이름 */
export const NAMESPACE = PREFIX.slice(0, -1);
export const TOPIC = new RegExp(`^${PREFIX.replaceAll('.', '\\.')}([a-z][a-z0-9-]*)\\.([a-z][a-z0-9-]*)\\.v([1-9]\\d*)$`);
export const TOPIC_FORM = `${PREFIX}<service>.<event>.v<major version>`;

export const isTopic = (id) => id.startsWith(PREFIX);
const parts = (id) => { const [service, event, version] = id.slice(PREFIX.length).split('.'); return { service, event, version }; };
export const ownerOf = (id) => parts(id).service;
export const deadLetterOf = (service) => `${PREFIX}${service}.dead-letter.v1`;
export const isDeadLetter = (id) => parts(id).event === 'dead-letter';
/** 전환하는 동안 두 버전을 함께 쓰므로 v2부터는 이름에 버전을 붙인다. */
export const typeName = (id) => {
  const { service, event, version } = parts(id);
  return `${service}-${event}`.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('') + (version === 'v1' ? '' : version.toUpperCase());
};

/** 같은 이벤트의 다른 주 버전 가운데 pick이 참인 가장 높은 것 */
export const otherVersion = (id, ids, pick) => {
  const [, service, event, version] = TOPIC.exec(id) ?? [], same = [...ids].map((x) => TOPIC.exec(x)).filter((m) => m && m[1] === service && m[2] === event && pick(Number(m[3]), Number(version)));
  return same.sort((a, b) => b[3] - a[3])[0]?.[0];
};

/** 파일 위치는 토픽 이름으로 정해진다. 경로는 specs/에서 시작한다. */
export const jsonFile = (id) => `json-schema/${id.slice(PREFIX.length)}.schema.json`;
export const topicOfJson = (file) => `${PREFIX}${file.replace(/^json-schema\//, '').replace('.schema.json', '')}`;
const PROTO_ROOT = `proto/${NAMESPACE.replaceAll('.', '/')}/`;
export const PROTO_FILES = `${PROTO_ROOT}*/v*/*.proto`;
export const protoFile = (id) => { const { service, event, version } = parts(id); return `${PROTO_ROOT}${service.replaceAll('-', '_')}/${version}/${event.replaceAll('-', '_')}.proto`; };
export const topicOfProto = (file) => { const [service, version, name] = file.slice(PROTO_ROOT.length).split('/'); return `${PREFIX}${service.replaceAll('_', '-')}.${name.replace('.proto', '').replaceAll('_', '-')}.${version}`; };
/** Protobuf 패키지. 파일의 폴더와 같고, -는 패키지에 쓸 수 없어 _로 적는다. */
export const protoPackage = (id) => { const { service, version } = parts(id); return `${NAMESPACE}.${service.replaceAll('-', '_')}.${version}`; };
/** 서비스의 주소나 토픽을 넣을 환경 변수의 이름. 셸의 변수 이름에 쓸 수 있는 글자만 남긴다. 생성 코드와 예시의 설정이 이 이름을 읽는다. */
export const variableOf = (service, end = 'URL') => `${service.toUpperCase().replace(/[^A-Z0-9]/g, '_').replace(/^(?=\d)/, '_')}_${end}`;
