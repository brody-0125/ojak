// 이 컴퓨터의 Kafka에서 모의 서버와 이벤트 계약 시험, 모의 이벤트를 받는 서비스가 쓰는 권한. 실제 토픽의 권한은 topics.js가 관리한다.
import kafkajs from 'kafkajs';
import { parse } from 'yaml';
import { mockReaders } from './mockexamples.js';

const { AclOperationTypes: Op, AclPermissionTypes, AclResourceTypes: Type, ResourcePatternTypes: Pattern } = kafkajs;
const allow = (user, operations, names, resourcePatternType = Pattern.LITERAL, resourceType = Type.TOPIC) => names.flatMap((resourceName) => operations.map((operation) => (
  { principal: `User:${user}`, host: '*', permissionType: AclPermissionTypes.ALLOW, operation, resourceType, resourceName, resourcePatternType })));

export function mockAcls(contracts) {
  const specs = contracts.filter((c) => c.type === 'ASYNCAPI');
  const topics = new Set(specs.flatMap((c) => Object.values(parse(c.content).channels ?? {}).map((channel) => channel.address).filter(Boolean)));
  return [
    // 모의 토픽(<서비스>events-)에만 만들고 쓴다. OrderEvents-는 인수 시험의 토픽이다.
    ...allow('seopdari', [Op.CREATE, Op.WRITE, Op.DESCRIBE], [...specs.map((c) => `${c.owner.replaceAll('-', '')}events-`), 'OrderEvents-'], Pattern.PREFIXED),
    // 이벤트 계약 시험은 스펙에 적힌 토픽과 인수 시험의 토픽(acceptance.)을 읽는다.
    ...allow('seopdari', [Op.READ, Op.DESCRIBE], [...topics]),
    ...allow('seopdari', [Op.READ, Op.DESCRIBE], ['acceptance.'], Pattern.PREFIXED),
    ...allow('seopdari', [Op.READ], ['seopdari-test-'], Pattern.PREFIXED, Type.GROUP),
    // 서비스 계정은 자기가 구독하는 이벤트의 모의 토픽만 읽는다.
    ...Object.entries(mockReaders(contracts)).flatMap(([service, names]) => allow(service, [Op.READ, Op.DESCRIBE], names)),
  ];
}
