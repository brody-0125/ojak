// Finite evidence for strict request oneOf checks. This is not a general
// schema-inclusion solver; unsupported assertions never establish a witness.
import { isDeepStrictEqual as equal } from 'node:util';
import Ajv2020 from 'ajv/dist/2020.js';

const groups = ['allOf', 'anyOf', 'oneOf'];
const simple = new Set(['type', 'enum', 'const', 'nullable', 'required', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties', 'uniqueItems', 'title', 'description', 'default', 'example', 'examples', 'deprecated', 'discriminator']);
const children = (schema) => [...groups.flatMap((key) => schema[key] ?? []), ...Object.values(schema.properties ?? {}), ...['items', 'additionalProperties'].map((key) => schema[key]).filter((child) => child && typeof child === 'object')];
function supported(schema, budget, depth = 0) {
  if (typeof schema === 'boolean') return true;
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || depth > 8 || --budget.left < 0) return false;
  if (Object.getOwnPropertySymbols(schema).some((s) => ['name', 'expand', 'closed', 'shared', 'value'].includes(s.description))) return false;
  if (schema.enum?.length > 64 || ['exclusiveMinimum', 'exclusiveMaximum'].some((key) => typeof schema[key] === 'boolean')) return false;
  if (Object.keys(schema).some((key) => !simple.has(key) && !groups.includes(key) && !['properties', 'items', 'additionalProperties'].includes(key))) return false;
  return children(schema).every((child) => supported(child, budget, depth + 1));
}

const alternatives = (schema) => [...(schema.oneOf?.length > 1 ? [schema.oneOf] : []), ...(schema.allOf ?? []).flatMap(alternatives)];
const finite = (schema) => schema.enum ?? (Object.hasOwn(schema, 'const') ? [schema.const] : undefined);
const types = (schema) => {
  const explicit = [schema.type].flat().filter(Boolean);
  return explicit.length ? [...explicit, ...(schema.nullable ? ['null'] : []), ...(explicit.includes('number') ? ['integer'] : [])] : undefined;
};
function disjoint(a, b) {
  const x = types(a), y = types(b), av = finite(a), bv = finite(b);
  if (x && y && !x.some((t) => y.includes(t))) return true;
  if (av && bv && !av.some((v) => bv.some((n) => equal(v, n)))) return true;
  // A discriminator mapping by itself does not constrain the instance. Two
  // explicitly required, disjoint literal tags on objects do.
  return x?.length === 1 && x[0] === 'object' && y?.length === 1 && y[0] === 'object' &&
    (a.required ?? []).some((key) => {
      const p = finite(a.properties?.[key] ?? {}), q = finite(b.properties?.[key] ?? {});
      return b.required?.includes(key) && p && q && !p.some((v) => q.some((n) => equal(v, n)));
    });
}
const pairwiseDisjoint = (branches) => branches.every((a, i) => branches.slice(i + 1).every((b) => disjoint(a, b)));
const sameAlternatives = (w, r) => {
  if (equal(w, r)) return true;
  if (!w.oneOf || !r.oneOf || w.oneOf.length !== r.oneOf.length) return false;
  const { oneOf: a, ...left } = w, { oneOf: b, ...right } = r;
  const rest = [...b];
  return equal(left, right) && a.every((entry) => {
    const i = rest.findIndex((other) => equal(entry, other));
    if (i < 0) return false;
    rest.splice(i, 1);
    return true;
  });
};

const basic = [null, false, true, 0, 1, -1, 0.5, '', 'a', 'b', [], {}];
function example(schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 4) return null;
  const values = finite(schema);
  if (values?.length) return values[0];
  const type = [schema.type].flat()[0];
  if (type === 'object' || schema.properties || schema.required) return requiredObject(schema, depth + 1);
  if (type === 'array') return [];
  if (type === 'string') return 'a';
  if (type === 'integer' || type === 'number') return schema.minimum ?? 1;
  if (type === 'boolean') return true;
  return null;
}
function requiredObject(schema, depth = 0, includeOptional = false) {
  if (depth > 4) return {};
  const names = includeOptional ? [...new Set([...(schema.required ?? []), ...Object.keys(schema.properties ?? {})])] : schema.required ?? [];
  return Object.fromEntries(names.slice(0, 16).map((name) => [name, example(schema.properties?.[name] ?? {}, depth + 1)]));
}
function witnesses(schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 4) return [];
  const branches = groups.flatMap((key) => schema[key] ?? []);
  // Include the minimally required object for each pair of alternatives so
  // overlapping required-property branches can be observed.
  const objects = [requiredObject(schema), requiredObject(schema, 0, true), ...branches.map((s) => ({ ...requiredObject(schema), ...requiredObject(s) }))].slice(0, 8);
  const combined = objects.flatMap((a, i) => objects.slice(i + 1).map((b) => ({ ...a, ...b })));
  return [...(finite(schema) ?? []), ...objects, ...combined, example(schema), ...branches.flatMap((s) => witnesses(s, depth + 1))].slice(0, 96);
}
let ajv;
export function exclusiveEvidence(writer, reader) {
  const choices = alternatives(reader), values = finite(writer);
  // A finite writer can also cover anyOf by sending different values to
  // different branches. The same exhaustive check avoids single-branch bias.
  if ((!choices.length && !(values && reader.anyOf)) || sameAlternatives(writer, reader)) return;
  const provenDisjoint = choices.every(pairwiseDisjoint);
  if (!values && provenDisjoint) return;
  return requestEvidence(writer, reader, provenDisjoint);
}

export function requestEvidence(writer, reader, provenDisjoint = false) {
  const values = finite(writer), unknown = { unresolved: true };
  if (!supported(writer, { left: 128 }) || !supported(reader, { left: 128 })) return provenDisjoint ? undefined : unknown;
  // Ajv is already used by the platform. Compile only bounded schemas in the
  // supported subset and remove the temporary entries after each comparison.
  ajv ??= new Ajv2020({ strict: false, validateFormats: false, logger: false });
  const w = JSON.parse(JSON.stringify(writer)), r = JSON.parse(JSON.stringify(reader));
  try {
    const old = ajv.compile(w), next = ajv.compile(r);
    // An old generated request sends declared properties. Do not invent
    // object fields solely from the new schema when picking a witness.
    const literals = witnesses(reader).filter((v) => v === null || typeof v !== 'object');
    const inspected = values ?? [...basic, ...witnesses(writer), ...literals].slice(0, 128);
    for (const v of inspected) if (old(v) && !next(v)) return { witness: v };
    // A finite enum/const is exhaustively checked, even if its values split
    // across branches. For non-finite schemas a sample cannot prove inclusion.
    return values ? { exact: true } : unknown;
  } catch { return provenDisjoint ? undefined : unknown; }
  finally { ajv.removeSchema(w); ajv.removeSchema(r); }
}
