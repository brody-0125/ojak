// 계약 저장소의 경계. 다른 모듈은 여기에 있는 기능만 쓰고, 어떤 제품에 저장하는지는 adapters/ 안에서 정한다.
// specs/의 계약을 등록하고, 배포 전에 깨지는 변경을 찾는다.
export { canonical, consumers, contracts, sameContent } from './specs.js';
export {
  absent, check, countContracts, fetchContract, oneCommand, prefetch, GROUP, isMissing, latest, propose, PROPOSAL, proposals, proposed, publish, pull, registered, REGISTRY_URL, registryState, savedNotice, unlist, versionList, versionLists, versionOfContent, withdraw,
  createDataContract, dataContractText, updateDataContract,
  deploymentRecord, deploymentRecords, deploymentServices, prepareDeployments, saveDeploymentRecord,
  ensureGroup, putSpec, specUrl,
  // 시험이 저장소를 준비하고 확인할 때만 쓴다. 다른 모듈은 쓰지 않는다(architecture.test.js).
  api, every,
} from './adapters/apicurio.js';
