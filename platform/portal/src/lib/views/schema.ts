// JSON 스키마를 화면에 보여 줄 필드 목록으로 바꾼다.
import type { Translate } from '@/i18n/translate';
import type { Schema } from '@/lib/catalog/types';

const LIMITS = [
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
  'default',
  'const',
];

export type Field = {
  name: string;
  type: string;
  required: boolean;
  deprecated: boolean;
  description?: string;
  limits: string;
  /** 이어서 펼칠 안쪽 객체. 여러 모양 가운데 하나를 고르는 필드면 여럿이다. */
  nested: Schema[];
};

/** allOf로 나눠 적은 것을 하나로 합친다. */
function merged(schema?: Schema): Schema {
  if (!schema?.allOf) return schema ?? {};
  return schema.allOf.map(merged).reduce(
    (a: Schema, b: Schema) => ({
      ...a,
      ...b,
      properties: { ...a.properties, ...b.properties },
      required: [...(a.required ?? []), ...(b.required ?? [])],
    }),
    { ...schema, allOf: undefined },
  );
}

/** 배열이면 항목의 스키마 */
function inner(schema?: Schema): Schema {
  const found = merged(schema);
  return found.type === 'array' ? inner(found.items) : found;
}

const choicesOf = (schema: Schema): Schema[] => schema.oneOf ?? schema.anyOf ?? [];
const hasFields = (schema: Schema) => Object.keys(inner(schema).properties ?? {}).length > 0;

export function typeOf(schema: Schema | undefined, t: Translate): string {
  const or = t('schema.or');
  const found = merged(schema);
  if (found.type === 'array') return `${typeOf(found.items, t)}[]`;
  const choices = choicesOf(found);
  if (choices.length) return [...new Set(choices.map((one) => typeOf(one, t)))].join(or);
  const type = found.type ?? (found.properties ? 'object' : found.enum ? 'string' : 'any');
  return [[type].flat().join(or), found.format && `(${found.format})`, found.nullable && t('schema.orNull')]
    .filter(Boolean)
    .join(' ');
}

function nestedOf(schema: Schema) {
  const found = inner(schema);
  return hasFields(found) ? [found] : choicesOf(found).filter(hasFields);
}

/** 허용 값과 조건. 필드 목록과 파라미터 표가 함께 쓴다. */
export function limitsOf(schema: Schema | undefined, t: Translate): string {
  const own = merged(schema);
  const values = inner(schema).enum;
  const limits = LIMITS.filter((key) => own[key] !== undefined).map((key) => `${key} ${JSON.stringify(own[key])}`);
  return [values && t('schema.oneOf', { values: values.join(', ') }), ...limits].filter(Boolean).join('; ');
}

/** 객체면 필드의 목록이, 여러 모양 가운데 하나면 그 모양의 목록이 나온다. 둘 다 비면 값 하나짜리 스키마다. */
export function describeSchema(schema: Schema | undefined, t: Translate) {
  const shape = inner(schema);
  const required = new Set(shape.required ?? []);
  const fields = Object.entries<Schema>(shape.properties ?? {}).map(([name, property]): Field => {
    const own = merged(property);
    return {
      name,
      type: typeOf(property, t),
      required: required.has(name),
      deprecated: Boolean(own.deprecated),
      description: property.description,
      limits: limitsOf(property, t),
      nested: nestedOf(property),
    };
  });
  return { fields, choices: choicesOf(shape), type: typeOf(schema, t) };
}
