import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import schema from '../schema/agentic.v0.1.json';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
const compiledValidate = ajv.compile(schema);

/**
 * Validate a parsed YAML object against the agentic schema v0.1.
 *
 * This checks structure and identity references. It does not parse YAML strings.
 * Use your preferred YAML parser (js-yaml, yaml, etc.) first.
 *
 * @example
 * ```ts
 * import * as yaml from 'js-yaml';
 * import { validate } from '@agenticdiagrams/schema';
 *
 * const doc = yaml.load(yamlString);
 * const result = validate(doc);
 * if (!result.valid) {
 *   console.error(result.errors);
 * }
 * ```
 */
export function validate(data: unknown): ValidationResult {
  const valid = compiledValidate(data);

  if (valid) {
    return validateIdentities(data);
  }

  const errors = (compiledValidate.errors ?? []).map((err) => {
    const path = err.instancePath || '/';
    const message = err.message || 'unknown error';
    return `${path}: ${message}`;
  });

  return { valid: false, errors };
}

const textEncoder = new TextEncoder();
const invalidIdCharacter = /[/\u0000-\u001f\u007f-\u009f\uD800-\uDFFF]/u;
const invalidIdMessage =
  'must be a nonblank ID of at most 256 UTF-8 bytes, without slashes, control characters, lone surrogates or reserved names';

function isStableId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 256 &&
    textEncoder.encode(value).length <= 256 &&
    !invalidIdCharacter.test(value) &&
    value !== '.' &&
    value !== '..' &&
    !(value.length >= 4 && value.startsWith('__') && value.endsWith('__'))
  );
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function ownValue(record: Record<string, unknown> | undefined, key: string): unknown {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

function escapePointerKey(key: string): string {
  return key.replaceAll('~', '~0').replaceAll('/', '~1');
}

/**
 * Validate optional IDs and edge references in a parsed JSON-compatible
 * document without requiring the full Agentic YAML structure. Unrelated
 * malformed containers and records are skipped. A supplied edge reference
 * requires a message with string endpoints that agree with its connection.
 * The input is never modified. Use validate() for full validation.
 */
export function validateIdentities(data: unknown): ValidationResult {
  const errors: string[] = [];
  const doc = asRecord(data);
  const edgesById = new Map<string, { path: string; from: unknown; to: unknown }>();
  const duplicateEdgeIds = new Set<string>();

  function indexEdges(edges: unknown, path: string, inlineFrom?: string): void {
    if (!Array.isArray(edges)) return;
    for (const [index, value] of edges.entries()) {
      const edge = asRecord(value);
      const id = ownValue(edge, 'id');
      if (id === undefined) continue;
      const idPath = `${path}/${index}/id`;
      if (!isStableId(id)) {
        errors.push(`${idPath}: ${invalidIdMessage}`);
        continue;
      }
      const first = edgesById.get(id);
      if (first) {
        duplicateEdgeIds.add(id);
        errors.push(`${idPath}: duplicate edge ID ${JSON.stringify(id)} (first at ${first.path})`);
      } else {
        edgesById.set(id, {
          path: idPath,
          from: inlineFrom ?? ownValue(edge, 'from'),
          to: ownValue(edge, 'to'),
        });
      }
    }
  }

  indexEdges(ownValue(doc, 'edges'), '/edges');
  const nodes = asRecord(ownValue(doc, 'nodes'));
  for (const [nodeId, value] of Object.entries(nodes ?? {})) {
    indexEdges(
      ownValue(asRecord(value), 'edges'),
      `/nodes/${escapePointerKey(nodeId)}/edges`,
      nodeId,
    );
  }

  const scenarios = asRecord(ownValue(doc, 'scenarios'));
  for (const [scenarioId, value] of Object.entries(scenarios ?? {})) {
    const steps = ownValue(asRecord(value), 'steps');
    if (!Array.isArray(steps)) continue;
    const ids = new Map<string, string>();
    const prefix = `/scenarios/${escapePointerKey(scenarioId)}/steps`;
    for (const [index, item] of steps.entries()) {
      const step = asRecord(item);
      const stepId = ownValue(step, 'id');
      const ref = ownValue(step, 'edge');
      if (stepId === undefined && ref === undefined) continue;
      const path = `${prefix}/${index}`;
      if (stepId !== undefined) {
        const id = stepId;
        if (!isStableId(id)) errors.push(`${path}/id: ${invalidIdMessage}`);
        else {
          const first = ids.get(id);
          if (first)
            errors.push(`${path}/id: duplicate step ID ${JSON.stringify(id)} (first at ${first})`);
          else ids.set(id, `${path}/id`);
        }
      }

      if (ref === undefined) continue;
      const id = ref;
      const from = ownValue(step, 'from');
      const to = ownValue(step, 'to');
      if (!isStableId(id)) {
        errors.push(`${path}/edge: ${invalidIdMessage}`);
      } else if (
        ownValue(step, 'nodes') !== undefined ||
        typeof from !== 'string' ||
        typeof to !== 'string'
      ) {
        errors.push(`${path}/edge: requires a message step with from and to endpoints`);
      } else {
        const edge = edgesById.get(id);
        if (!edge) {
          errors.push(`${path}/edge: unknown edge ID ${JSON.stringify(id)}`);
        } else if (!duplicateEdgeIds.has(id) && (edge.from !== from || edge.to !== to)) {
          errors.push(
            `${path}/edge: from and to must match the directed connection at ${edge.path}`,
          );
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}
