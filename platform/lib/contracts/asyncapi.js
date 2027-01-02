import { MIMEType } from 'node:util';
import { isJson } from './openapi.js';

// Omitted types keep the caller's fallback. A declared type must describe one payload, not a range.
export function messageFormat(doc, message) {
  const { contentType = doc.defaultContentType } = message ?? {};
  if (contentType === undefined) return undefined;
  if (typeof contentType !== 'string') return 'other';
  let type;
  try { type = new MIMEType(contentType).essence; } catch { return 'other'; }
  if (type === 'application/protobuf' || type === 'application/x-protobuf') return 'protobuf';
  return !type.includes('*') && isJson(type) ? 'json' : 'other';
}
