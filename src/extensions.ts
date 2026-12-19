import type { ValidationResult } from './identity';

export type AgenticExtensionValue =
  | null
  | boolean
  | number
  | string
  | AgenticExtensionValue[]
  | { [key: string]: AgenticExtensionValue };

export type AgenticExtensions = Record<string, AgenticExtensionValue>;

const namespacePattern =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?![\s\S])/;
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);
const maxKeyBytes = 128;
const maxMapBytes = 16 * 1024;
const maxDocumentBytes = 64 * 1024;
const maxDepth = 8;
const maxEntries = 64;
const maxNamespaces = 32;
const encoder = new TextEncoder();

function record(value: unknown): object | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
}

function plainRecord(value: unknown): object | undefined {
  const object = record(value);
  if (!object) return;
  const prototype = Object.getPrototypeOf(object);
  if (prototype === Object.prototype || prototype === null) return object;
}

function ownProperty(value: unknown, key: string): PropertyDescriptor | undefined {
  const object = record(value);
  return object && Object.getOwnPropertyDescriptor(object, key);
}

function ownValue(value: unknown, key: string): unknown {
  return ownProperty(value, key)?.value;
}

function pointer(id: string): string {
  return id.replaceAll('~', '~0').replaceAll('/', '~1');
}

/**
 * Validate the portable extension maps on a parsed document or document-shaped
 * subset. Returns the first extension error without echoing extension content.
 * Use validate() from the main entry point for full Agentic YAML validation.
 */
export function validateExtensions(data: unknown): ValidationResult {
  let documentBytes = 0;

  function check(owner: unknown, path: string): string | undefined {
    const descriptor = ownProperty(owner, 'extensions');
    if (!descriptor) {
      const object = record(owner);
      if (object && 'extensions' in object) return `${path}: inherited extensions are not allowed`;
      return;
    }
    const extensions = descriptor.value;
    if (!descriptor.enumerable || !plainRecord(extensions))
      return `${path}: extensions must be a plain object`;

    let remaining = maxMapBytes;
    const tooLarge = 'extensions exceed 16 KiB of compact JSON';
    const tooMany = 'extension containers have too many entries';
    const nonJson = 'extensions must contain only plain JSON data';
    const ancestors = new Set<object>();

    function measure(value: unknown, depth: number): string | undefined {
      if (depth > maxDepth) return 'extension value exceeds depth 8';
      if (typeof value === 'number' && !Number.isFinite(value)) return nonJson;
      if (
        value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        typeof value === 'number'
      ) {
        // Each UTF-16 code unit consumes at least one byte in its JSON encoding.
        if (typeof value === 'string' && value.length > remaining) return tooLarge;
        remaining -= encoder.encode(JSON.stringify(value)).length;
        return remaining < 0 ? tooLarge : undefined;
      }

      const array = Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype;
      const object = array ? value : plainRecord(value);
      if (!object || ancestors.has(object)) return nonJson;
      if (array && value.length > maxEntries) return tooMany;
      const keys = Reflect.ownKeys(object);
      const count = array ? value.length : keys.length;
      const namespaces = depth === -1;
      if (count > (namespaces ? maxNamespaces : maxEntries)) return tooMany;
      if (array && keys.length !== count + 1) return nonJson;
      remaining -= 2 + Math.max(0, count - 1); // Braces or brackets and commas.
      if (remaining < 0) return tooLarge;
      ancestors.add(object);
      for (let index = 0; index < count; index++) {
        const key = array ? String(index) : keys[index];
        if (typeof key !== 'string') return nonJson;
        if (!array) {
          if (key.length > maxKeyBytes || encoder.encode(key).length > maxKeyBytes)
            return 'extension key exceeds 128 UTF-8 bytes';
          if (unsafeKeys.has(key)) return 'extension contains an unsafe object key';
          if (namespaces && !namespacePattern.test(key))
            return 'extension namespace must be lower-case reverse-domain notation';
          remaining -= encoder.encode(JSON.stringify(key)).length + 1; // Key and colon.
          if (remaining < 0) return tooLarge;
        }
        const entry = Object.getOwnPropertyDescriptor(object, key);
        if (!entry?.enumerable || !Object.hasOwn(entry, 'value')) return nonJson;
        const issue = measure(entry.value, depth + 1);
        if (issue) return issue;
      }
      ancestors.delete(object);
    }

    const issue = measure(extensions, -1);
    if (issue) return `${path}: ${issue}`;
    documentBytes += maxMapBytes - remaining;
    if (documentBytes > maxDocumentBytes)
      return `${path}: document extensions exceed 64 KiB of compact JSON`;
  }

  function checkEdges(edges: unknown, path: string): string | undefined {
    if (!Array.isArray(edges)) return;
    for (let index = 0; index < edges.length; index++) {
      const entry = Object.getOwnPropertyDescriptor(edges, String(index));
      if (!entry || !('value' in entry)) return `${path}/${index}: expected a JSON array entry`;
      const issue = check(entry.value, `${path}/${index}/extensions`);
      if (issue) return issue;
    }
  }

  function checkDocument(): string | undefined {
    const issue = check(data, '/extensions') ?? checkEdges(ownValue(data, 'edges'), '/edges');
    if (issue) return issue;
    const nodes = record(ownValue(data, 'nodes'));
    for (const id of Object.keys(nodes ?? {})) {
      const node = ownValue(nodes, id);
      const path = `/nodes/${pointer(id)}`;
      const nodeIssue =
        check(node, `${path}/extensions`) ?? checkEdges(ownValue(node, 'edges'), `${path}/edges`);
      if (nodeIssue) return nodeIssue;
    }
    const scenarios = record(ownValue(data, 'scenarios'));
    for (const id of Object.keys(scenarios ?? {})) {
      const scenarioIssue = check(ownValue(scenarios, id), `/scenarios/${pointer(id)}/extensions`);
      if (scenarioIssue) return scenarioIssue;
    }
  }

  const issue = checkDocument();
  return issue ? { valid: false, errors: [issue] } : { valid: true, errors: [] };
}
