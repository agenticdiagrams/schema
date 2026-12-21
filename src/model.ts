import type { ValidationResult } from './identity';
import { invalidIdMessage, isStableId } from './stableId';

export type AgenticBendSide = 'n' | 'e' | 's' | 'w';
export type AgenticBendHandle =
  AgenticBendSide | 'auto' | { side: AgenticBendSide; offset: number } | { x: number; y: number };

export interface AgenticEdgeBends {
  source: AgenticBendHandle;
  target: AgenticBendHandle;
  entry?: number;
  exit?: number;
  guides: { axis: 'x' | 'y'; offset: number }[];
}

export interface AgenticView {
  name: string;
  nodes: string[];
  /** Omit to induce model edges with two visible endpoints. */
  edges?: string[];
  /** Add nodes carrying any of these tags. */
  include_tags?: string[];
  exclude_nodes?: string[];
  exclude_edges?: string[];
  positions?: Record<string, [number, number]>;
  /** A null value resets the model's bends for this view. */
  edge_bends?: Record<string, AgenticEdgeBends | null>;
  collapsed?: Record<string, boolean>;
  /** Omit to show all layers. An empty list shows only the unassigned base. */
  visible_layers?: string[];
}

export interface AgenticLayer {
  name: string;
  nodes?: string[];
  edges?: string[];
  locked?: boolean;
}

export type AgenticArchitectureRole = 'person' | 'system' | 'container' | 'component';

export type AgenticArchitectureNode = {
  role: AgenticArchitectureRole;
  parent?: string;
} & ({ source_url?: string; detail_view?: never } | { source_url?: never; detail_view?: string });

export interface AgenticModelSections {
  views?: Record<string, AgenticView>;
  layers?: Record<string, AgenticLayer>;
  architecture?: Record<string, AgenticArchitectureNode>;
  tags?: Record<string, string[]>;
}

export interface AgenticModelGraphIds {
  nodeIds: readonly string[];
  edgeIds: readonly string[];
}

const maxViews = 64;
const maxLayers = 64;
const maxNodeRefs = 2000;
const maxEdgeRefs = 4000;
const maxGraphNodes = 10000;
const maxGraphEdges = 20000;
const maxSectionEntries = 20000;
const sectionKeys = ['views', 'layers', 'architecture', 'tags'] as const;
const sides = ['n', 'e', 's', 'w'] as const;
const axes = ['x', 'y'] as const;
type Check = (value: unknown, path: string) => void;

class ModelSectionError extends Error {}

function fail(path: string, issue: string): never {
  throw new ModelSectionError(`${path}: ${issue}`);
}

function childPath(path: string, key: string | number): string {
  return `${path}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;
}

function plainRecord(value: unknown, path: string): object {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    fail(path, 'must be a plain object');
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail(path, 'must be a plain object');
  return value;
}

function ownData(object: object, key: string, path: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value'))
    fail(path, 'must be an enumerable own data property');
  return descriptor.value;
}

function optionalData(object: object, key: string, path: string): unknown {
  if (key in object) return ownData(object, key, path);
}

function entries(value: unknown, path: string, max: number): [string, unknown][] {
  const record = plainRecord(value, path);
  const keys = Reflect.ownKeys(record);
  if (keys.length > max) fail(path, `must contain at most ${max} properties`);
  return keys.map((key) => {
    if (typeof key !== 'string') fail(path, 'must have only string keys');
    return [key, ownData(record, key, childPath(path, key))];
  });
}

function array(value: unknown, path: string, max: number, min = 0): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype)
    fail(path, 'must be a plain array');
  if (value.length < min || value.length > max)
    fail(path, `must contain between ${min} and ${max} items`);
  if (Reflect.ownKeys(value).length !== value.length + 1)
    fail(path, 'must be a dense array without additional properties');
  return Array.from({ length: value.length }, (_, index) =>
    ownData(value, String(index), childPath(path, index)),
  );
}

function modelId(value: unknown, path: string): string {
  if (!isStableId(value) || value === 'constructor' || value === 'prototype')
    fail(path, invalidIdMessage);
  return value;
}

function text(value: unknown, path: string, max: number): string {
  if (
    typeof value !== 'string' ||
    value.length > max * 2 ||
    !/\S/.test(value) ||
    [...value].length > max
  )
    fail(path, `must be a nonblank string of at most ${max} characters`);
  return value;
}

function number(value: unknown, path: string, min = -Infinity, max = Infinity): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'must be a finite number');
  if (value < min || value > max) fail(path, `must be between ${min} and ${max}`);
}

function boolean(value: unknown, path: string): void {
  if (typeof value !== 'boolean') fail(path, 'must be a boolean');
}

function choice<T extends string>(value: unknown, path: string, options: readonly T[]): T {
  const match = options.find((item) => item === value);
  if (match === undefined) fail(path, `must be one of ${options.join(', ')}`);
  return match;
}

function sourceUrl(value: unknown, path: string): void {
  const input = text(value, path, 2048);
  const match = /^https?:\/\/([^/?#]+)([/?#].*)?$/i.exec(input);
  const authority = match?.[1];
  const suffix = match?.[2] ?? '';
  if (
    !authority ||
    authority.includes('@') ||
    /[^\x21-\x7e]|[<>"{}|^\x60\\]/.test(input) ||
    /[[\]]|#.*#/.test(suffix) ||
    /%(?![a-f0-9]{2})/i.test(input)
  )
    fail(path, 'must be an absolute HTTP(S) URL without credentials');
  try {
    new URL(input);
  } catch {
    fail(path, 'must be an absolute HTTP(S) URL without credentials');
  }
}

function graphIds(
  data: object,
  supplied?: AgenticModelGraphIds,
): {
  nodes: Set<string>;
  edges: Set<string>;
} {
  function add(ids: Set<string>, value: unknown, path: string): void {
    // Legacy graph IDs need only be strings in the index. A new reference must satisfy modelId.
    if (typeof value !== 'string') fail(path, 'must be an ID string');
    if (ids.has(value)) fail(path, 'duplicate graph ID');
    ids.add(value);
  }
  const nodes = new Set<string>();
  const edges = new Set<string>();
  if (supplied !== undefined) {
    const graph = plainRecord(supplied, '/graph');
    for (const [key, ids, max] of [
      ['nodeIds', nodes, maxGraphNodes],
      ['edgeIds', edges, maxGraphEdges],
    ] as const) {
      const path = `/graph/${key}`;
      array(ownData(graph, key, path), path, max).forEach((id, i) =>
        add(ids, id, childPath(path, i)),
      );
    }
    return { nodes, edges };
  }

  let edgeCount = 0;
  function indexEdges(value: unknown, path: string): void {
    const list = array(value, path, maxGraphEdges - edgeCount);
    edgeCount += list.length;
    list.forEach((item, i) => {
      const edgePath = childPath(path, i);
      const edge = plainRecord(item, edgePath);
      const at = `${edgePath}/id`;
      const id = optionalData(edge, 'id', at);
      if (id !== undefined) add(edges, id, at);
    });
  }

  const rootEdges = optionalData(data, 'edges', '/edges');
  if (rootEdges !== undefined) indexEdges(rootEdges, '/edges');
  const rootNodes = optionalData(data, 'nodes', '/nodes');
  if (rootNodes === undefined) return { nodes, edges };

  for (const [id, value] of entries(rootNodes, '/nodes', maxGraphNodes)) {
    nodes.add(id);
    const path = childPath('/nodes', id);
    const node = plainRecord(value, path);
    const at = `${path}/edges`;
    const inline = optionalData(node, 'edges', at);
    if (inline !== undefined) indexEdges(inline, at);
  }
  return { nodes, edges };
}

/**
 * Validate the portable views, layers, architecture and tags on a parsed YAML
 * document or document-shaped subset. Supply native node/edge IDs to validate
 * these same sections without a YAML graph. Returns the first error.
 */
export function validateModelSections(
  data: unknown,
  suppliedGraph?: AgenticModelGraphIds,
): ValidationResult {
  try {
    if (data && typeof data === 'object' && sectionKeys.some((key) => key in data)) {
      checkSections(plainRecord(data, '/'), suppliedGraph);
    }
    return { valid: true, errors: [] };
  } catch (error) {
    if (!(error instanceof ModelSectionError)) throw error;
    return { valid: false, errors: [error.message] };
  }
}

function checkSections(data: object, suppliedGraph?: AgenticModelGraphIds): void {
  const layerData = optionalData(data, 'layers', '/layers');
  const viewData = optionalData(data, 'views', '/views');
  const tagData = optionalData(data, 'tags', '/tags');
  const architectureData = optionalData(data, 'architecture', '/architecture');
  if ([layerData, viewData, tagData, architectureData].every((value) => value === undefined))
    return;

  const { nodes, edges } = graphIds(data, suppliedGraph);
  const layers = new Set<string>();
  const views = new Set<string>();
  const parents = new Map<string, string | undefined>();
  let remaining = maxSectionEntries;

  function spend(count: number, path: string): void {
    remaining -= count;
    if (remaining < 0) fail(path, `model sections exceed ${maxSectionEntries} total entries`);
  }

  function sectionArray(value: unknown, path: string, max: number, min = 0): unknown[] {
    const items = array(value, path, max, min);
    spend(items.length, path);
    return items;
  }

  function fields(value: unknown, path: string, checks: Record<string, Check>, required: string[]) {
    const properties = entries(value, path, Object.keys(checks).length);
    for (const key of required) {
      if (properties.find(([name]) => name === key)?.[1] === undefined)
        fail(childPath(path, key), 'is required');
    }
    for (const [key, field] of properties) {
      const at = childPath(path, key);
      if (!Object.hasOwn(checks, key)) fail(at, 'unknown property');
      if (field === undefined) continue;
      spend(1, path);
      checks[key](field, at);
    }
  }

  function dictionary(
    value: unknown,
    path: string,
    max: number,
    check: (item: unknown, at: string, key: string) => void,
    known?: Set<string>,
  ) {
    const properties = entries(value, path, max);
    spend(properties.length, path);
    for (const [key, field] of properties) {
      const at = childPath(path, key);
      modelId(key, at);
      if (known && !known.has(key)) fail(at, 'unknown graph ID');
      check(field, at, key);
    }
  }

  function list(
    value: unknown,
    path: string,
    max: number,
    parse: (item: unknown, at: string) => string,
  ): void {
    const items = sectionArray(value, path, max);
    const unique = new Set<string>();
    items.forEach((item, i) => {
      const at = childPath(path, i);
      const parsed = parse(item, at);
      if (unique.has(parsed)) fail(at, 'duplicate value');
      unique.add(parsed);
    });
  }

  function reference(value: unknown, path: string, known: Set<string>): string {
    const id = modelId(value, path);
    if (!known.has(id)) fail(path, 'unknown model ID');
    return id;
  }

  const references =
    (known: Set<string>, max: number): Check =>
    (value, path) =>
      list(value, path, max, (item, at) => reference(item, at, known));

  const name: Check = (value, path) => text(value, path, 128);
  const tags: Check = (value, path) => list(value, path, 32, (item, at) => text(item, at, 64));
  const nodeRefs = references(nodes, maxNodeRefs);
  const edgeRefs = references(edges, maxEdgeRefs);
  const layerRefs = references(layers, maxLayers);
  const position: Check = (value, path) =>
    sectionArray(value, path, 2, 2).forEach((coordinate, i) =>
      number(coordinate, childPath(path, i)),
    );
  const bendOffset: Check = (value, path) => number(value, path, -1_000_000, 1_000_000);
  const bendHandle: Check = (value, path) => {
    if (typeof value === 'string') {
      choice(value, path, [...sides, 'auto']);
    } else if (value && typeof value === 'object' && Object.hasOwn(value, 'side')) {
      fields(
        value,
        path,
        {
          side: (side, at) => choice(side, at, sides),
          offset: (offset, at) => number(offset, at, 0, 1),
        },
        ['side', 'offset'],
      );
    } else {
      fields(value, path, { x: number, y: number }, ['x', 'y']);
    }
  };
  const edgeBends: Check = (value, path) => {
    if (value === null) return;
    fields(
      value,
      path,
      {
        source: bendHandle,
        target: bendHandle,
        entry: bendOffset,
        exit: bendOffset,
        guides: (guides, at) => {
          let previous: 'x' | 'y' | undefined;
          sectionArray(guides, at, 24, 1).forEach((guide, i) => {
            fields(
              guide,
              childPath(at, i),
              {
                axis: (axis, axisPath) => {
                  const current = choice(axis, axisPath, axes);
                  if (current === previous)
                    fail(axisPath, 'adjacent bend guide axes must alternate');
                  previous = current;
                },
                offset: bendOffset,
              },
              ['axis', 'offset'],
            );
          });
        },
      },
      ['source', 'target', 'guides'],
    );
  };

  if (layerData !== undefined) {
    dictionary(layerData, '/layers', maxLayers, (value, path, key) => {
      layers.add(key);
      fields(value, path, { name, nodes: nodeRefs, edges: edgeRefs, locked: boolean }, ['name']);
    });
  }
  if (viewData !== undefined) {
    dictionary(viewData, '/views', maxViews, (value, path, key) => {
      if (key === 'all') fail(path, 'the All view is implicit');
      views.add(key);
      fields(
        value,
        path,
        {
          name,
          nodes: nodeRefs,
          edges: edgeRefs,
          include_tags: tags,
          exclude_nodes: nodeRefs,
          exclude_edges: edgeRefs,
          positions: (item, at) => dictionary(item, at, maxNodeRefs, position, nodes),
          edge_bends: (item, at) => dictionary(item, at, maxEdgeRefs, edgeBends, edges),
          collapsed: (item, at) => dictionary(item, at, maxNodeRefs, boolean, nodes),
          visible_layers: layerRefs,
        },
        ['name', 'nodes'],
      );
    });
  }
  if (tagData !== undefined) {
    dictionary(tagData, '/tags', maxNodeRefs, tags, nodes);
  }
  if (architectureData !== undefined) {
    dictionary(
      architectureData,
      '/architecture',
      maxNodeRefs,
      (value, path, key) => {
        let parent: string | undefined;
        fields(
          value,
          path,
          {
            role: (role, at) => choice(role, at, ['person', 'system', 'container', 'component']),
            parent: (id, at) => {
              parent = reference(id, at, nodes);
            },
            source_url: (url, at) => {
              if (optionalData(value as object, 'detail_view', `${path}/detail_view`) !== undefined)
                fail(at, 'source_url and detail_view are mutually exclusive');
              sourceUrl(url, at);
            },
            detail_view: (id, at) => reference(id, at, views),
          },
          ['role'],
        );
        parents.set(key, parent);
      },
      nodes,
    );
  }

  // Mark each chain after visiting it, so shared ancestors are checked only once.
  const checked = new Set<string>();
  for (const node of parents.keys()) {
    const chain = new Set<string>();
    let id: string | undefined = node;
    while (id !== undefined && !checked.has(id)) {
      const at = `${childPath('/architecture', id)}/parent`;
      if (chain.has(id)) fail(at, 'architecture parent cycle');
      chain.add(id);
      const parent: string | undefined = parents.get(id);
      if (parent !== undefined && !parents.has(parent))
        fail(at, 'parent must have an architecture role');
      id = parent;
    }
    for (const member of chain) checked.add(member);
  }
}
