// 화면에 보여 주는 ojak 명령. 서버와 브라우저가 함께 쓴다.
/** 터미널에 붙여 넣는 명령에는 이름만 들어가게 한다. */
const word = (value: string) => String(value).replace(/[^\p{L}\p{N}._-]+/gu, '');

/** 필드의 경로에는 배열을 나타내는 []도 들어 있다. zsh가 파일 이름 패턴으로 읽지 않게 따옴표로 감싼다. */
const paths = (fields: string[]) => {
  const text = fields.map((f) => f.replace(/[^\p{L}\p{N}._[\]-]+/gu, '')).join(',');
  return text.includes('[') ? `'${text}'` : text;
};

/** 서비스의 폴더에서 그대로 실행하는 명령. 필드를 고르지 않으면 모든 필드를 쓴다고 선언한다. */
export const addApi = (service: string, operation: string, fields: string[] = []) =>
  `ojak add ${word(service)}-api --operations ${word(operation)}${fields.length ? ` --fields ${paths(fields)}` : ''}`;

/** 큰따옴표 안에서 셸이 다르게 읽는 글자를 뺀다. */
export const cleanPurpose = (value: string) => value.replace(/[\s"$`\\!\p{Cc}]+/gu, ' ').trim();

/** 서비스의 폴더에서 그대로 실행하는 명령. purpose는 개인정보가 있는 이벤트에만 적는다. */
export const requestSubscription = (event: string, fields: string[] = [], purpose?: string) =>
  `ojak request subscribe ${word(event)}${fields.length ? ` --fields ${paths(fields)}` : ''}${purpose ? ` --purpose "${cleanPurpose(purpose)}"` : ''}`;

/** 제안에서 더하거나 바꾼 것으로 코드를 만드는 명령. 그런 것이 없으면 명령도 없다. */
export function addProposal(service: string, name: string, operations: string[]) {
  const words = operations.map(word).filter(Boolean);
  return words.length
    ? `ojak add ${word(service)}-api --proposal ${word(name)} --operations ${words.join(',')}`
    : undefined;
}

/** 쓰는 쪽의 코드 생성기가 읽을 스키마를 저장하는 명령 */
export const pullSchema = (service: string) => `ojak pull ${word(service)}-graphql schema.graphql`;
