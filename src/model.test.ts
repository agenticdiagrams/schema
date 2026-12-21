import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it, vi } from 'vitest';
import fixture from '../examples/research-assistant-views.json';
import schema from '../schema/agentic.v0.1.json';
import invalidFixture from './fixtures/invalid-model.json';
import { validate, validateModelSections } from './index';

const idGraph = { nodeIds: ['a', 'b', 'zone', 'a~b'], edgeIds: ['a-b', 'b-a'] } as const;
const view = (options: Record<string, unknown>) => ({
  views: { saved: { name: 'Saved view', nodes: ['a'], ...options } },
});
const ajv = new Ajv2020();
addFormats(ajv);
const validateStructure = ajv.compile(schema);

describe('portable model sections', () => {
  it('accepts C4 views, overlapping layers and local overrides without altering the input', () => {
    const before = structuredClone(fixture);
    expect(validateStructure(fixture)).toBe(true);
    expect(validateModelSections(fixture).valid).toBe(true);
    expect(validate(fixture).valid).toBe(true);
    expect(fixture).toEqual(before);
    expect(validateStructure(invalidFixture)).toBe(true);
    expect(validate(invalidFixture).errors[0]).toContain('architecture parent cycle');
  });

  it('preserves legacy files with unnamed edges or no model sections', () => {
    expect(validate({ agentic: '0.1' }).valid).toBe(true);
    expect(
      validate({
        agentic: '0.1',
        nodes: { a: { type: 'agent', edges: [{ to: 'b' }] }, b: { type: 'tool' } },
        edges: [{ from: 'b', to: 'a' }],
        ...view({}),
      }).valid,
    ).toBe(true);
  });

  it('treats undefined optional own properties as omitted in programmatic documents', () => {
    const programmatic = {
      agentic: '0.1',
      nodes: {
        a: { type: 'tool', edges: undefined },
        b: { type: 'tool', edges: [{ id: undefined, to: 'a' }] },
      },
      edges: [{ id: undefined, from: 'a', to: 'b' }],
      ...view({ edges: undefined, visible_layers: undefined }),
      layers: undefined,
      architecture: {
        a: { role: 'system', detail_view: undefined, source_url: 'https://example.com' },
        b: { role: 'component', parent: undefined, detail_view: 'saved', source_url: undefined },
      },
    };
    for (const doc of [
      { agentic: '0.1', views: undefined },
      { ...programmatic, edges: undefined },
      programmatic,
    ]) {
      expect(validateStructure(doc)).toBe(true);
      expect(validateModelSections(doc).valid).toBe(true);
      expect(validate(doc).valid).toBe(true);
    }
    for (const sections of [
      view({ nodes: undefined }),
      view({ camera: undefined }),
      { views: { saved: undefined } },
      { tags: { a: undefined } },
      { tags: { a: [undefined] } },
    ]) {
      expect(validateModelSections(sections, idGraph).valid).toBe(false);
    }
  });

  it('checks every kind of model reference against native ID lists', () => {
    expect(
      validateModelSections(
        {
          ...view({
            edges: [],
            exclude_nodes: ['b'],
            exclude_edges: ['a-b'],
            collapsed: { zone: false },
            positions: { b: [-20, 0] },
            edge_bends: { 'b-a': null },
            include_tags: ['future tag'],
            visible_layers: ['platform'],
          }),
          layers: { platform: { name: 'Platform', nodes: ['b'], edges: ['a-b'] } },
          architecture: { a: { role: 'system', detail_view: 'saved' } },
          tags: { 'a~b': ['Service', 'service'] },
        },
        idGraph,
      ).valid,
    ).toBe(true);

    for (const [sections, path] of [
      [view({ nodes: ['unknown'] }), '/views/saved/nodes/0'],
      [view({ edges: ['unknown'] }), '/views/saved/edges/0'],
      [view({ exclude_nodes: ['unknown'] }), '/views/saved/exclude_nodes/0'],
      [view({ exclude_edges: ['unknown'] }), '/views/saved/exclude_edges/0'],
      [view({ positions: { 'unknown~id': [0, 0] } }), '/views/saved/positions/unknown~0id'],
      [view({ collapsed: { unknown: false } }), '/views/saved/collapsed/unknown'],
      [view({ edge_bends: { unknown: null } }), '/views/saved/edge_bends/unknown'],
      [view({ visible_layers: ['unknown'] }), '/views/saved/visible_layers/0'],
      [{ layers: { x: { name: 'X', nodes: ['unknown'] } } }, '/layers/x/nodes/0'],
      [{ layers: { x: { name: 'X', edges: ['unknown'] } } }, '/layers/x/edges/0'],
      [{ tags: { unknown: [] } }, '/tags/unknown'],
      [{ architecture: { unknown: { role: 'system' } } }, '/architecture/unknown'],
      [{ architecture: { a: { role: 'system', parent: 'unknown' } } }, '/architecture/a/parent'],
      [
        { architecture: { a: { role: 'system', detail_view: 'all' } } },
        '/architecture/a/detail_view',
      ],
    ] as const) {
      expect(validateModelSections(sections, idGraph).errors[0]).toContain(`${path}:`);
    }
  });

  it('indexes explicit inline edge IDs and catches duplicate graph IDs', () => {
    const copy = structuredClone(fixture);
    copy.nodes.planner.edges[0].id = 'missing-id';
    expect(validateModelSections(copy).errors[0]).toContain('/layers/platform/edges/0:');
    copy.nodes.planner.edges[0].id = copy.edges[0].id;
    expect(validateModelSections(copy).errors[0]).toContain('/nodes/planner/edges/0/id: duplicate');
    expect(
      validateModelSections(view({}), { ...idGraph, edgeIds: ['same', 'same'] }).errors[0],
    ).toContain('/graph/edgeIds/1: duplicate');
    expect(
      validateModelSections(view({}), { ...idGraph, nodeIds: ['same', 'same'] }).errors[0],
    ).toContain('/graph/nodeIds/1: duplicate');
    expect(
      validateModelSections(view({}), { ...idGraph, edgeIds: Array(20001) }).errors[0],
    ).toContain('/graph/edgeIds: must contain between 0 and 20000 items');
  });

  it('rejects unknown properties, duplicate list entries and reserved IDs', () => {
    for (const sections of [
      { views: { saved: { name: 'Missing nodes' } } },
      { views: { all: { name: 'Reserved', nodes: [] } } },
      { views: { constructor: { name: 'Reserved', nodes: [] } } },
      { views: { ['__proto__']: { name: 'Reserved', nodes: [] } } },
      { tags: { a: ['worker', 'worker'] } },
      { layers: { layer: { name: 'Multiples', edges: ['a-b', 'a-b'] } } },
      view({ nodes: ['a', 'a'] }),
      view({ include_tags: [' ', 'x'] }),
      view({ camera: [0, 0, 1] }),
      view({ positions: { a: [0, 0, 0] } }),
      view({ collapsed: { a: 'true' } }),
      { architecture: { a: { role: 'agent' } } },
    ]) {
      expect(validateStructure({ agentic: '0.1', ...sections }), JSON.stringify(sections)).toBe(
        false,
      );
      expect(validateModelSections(sections, idGraph).valid, JSON.stringify(sections)).toBe(false);
    }
    expect(
      validateModelSections({ views: { ['😀'.repeat(65)]: { name: 'Long', nodes: [] } } }).valid,
    ).toBe(false);
  });

  it('validates bend shape, handles, bounds and alternation', () => {
    const bends = {
      source: { x: 10, y: 15 },
      target: 'auto',
      exit: -1000000,
      guides: [{ axis: 'x', offset: 1000000 }],
    };
    expect(validateModelSections(view({ edge_bends: { 'a-b': bends } }), idGraph).valid).toBe(true);
    for (const patch of [
      { guides: [] },
      { guides: Array.from({ length: 25 }, (_, i) => ({ axis: i % 2 ? 'y' : 'x', offset: 0 })) },
      { guides: [{ axis: 'y', offset: 1000001 }] },
      {
        guides: [
          { axis: 'y', offset: 1 },
          { axis: 'y', offset: 2 },
        ],
      },
      { target: { side: 'n', offset: 2 } },
      { target: { x: 0, y: 0, offset: 0 } },
      { entry: Infinity },
    ]) {
      const sections = view({ edge_bends: { 'a-b': { ...bends, ...patch } } });
      expect(validateModelSections(sections, idGraph).valid).toBe(false);
    }
    expect(validateModelSections(view({ positions: { a: [Infinity, 0] } }), idGraph).valid).toBe(
      false,
    );
  });

  it('requires role-bearing parents and safe detail destinations', () => {
    expect(
      validateModelSections({ architecture: { a: { role: 'system', parent: 'b' } } }, idGraph)
        .errors[0],
    ).toContain('parent must have an architecture role');
    const self = { architecture: { a: { role: 'system', parent: 'a' } } };
    expect(validateModelSections(self, idGraph).errors[0]).toContain('architecture parent cycle');
    for (const url of [
      'javascript:alert(1)',
      '//example.com/view',
      'https:example.com/view',
      'http:///example.com/view',
      'https://user:secret@example.com',
      'https://@example.com',
      'https://a.example\\@b.example',
      'https://exa\tmple.com',
      'https://example.com/f%F',
      'https://example.com/é',
    ]) {
      const sections = { architecture: { a: { role: 'component', source_url: url } } };
      expect(validateModelSections(sections, idGraph).valid, url).toBe(false);
    }
    const pinned = {
      architecture: { a: { role: 'component', source_url: 'http://[::1]:8080/src/%C3%A9.ts#L2' } },
    };
    expect(validateModelSections(pinned, idGraph).valid).toBe(true);
    expect(validateStructure({ agentic: '0.1', ...pinned })).toBe(true);
    const both = {
      ...view({}),
      architecture: {
        a: { role: 'system', source_url: 'https://example.com', detail_view: 'saved' },
      },
    };
    expect(validateModelSections(both, idGraph).errors[0]).toContain('mutually exclusive');
  });

  it.each([
    ['https://example.com/app/[id]/page.tsx', false],
    ['https://example.com/?filter[]=x', false],
    ['https://example.com/#lines#L2', false],
    ['https://example.com/#lines[1]', false],
    ['https://example.com/app/%5Bid%5D/page.tsx?filter%5B%5D=x#lines%23L2', true],
    ['http://[2001:db8::1]:8080/src/%C3%A9.ts#L2', true],
  ])('checks source URL %s consistently', (source_url, valid) => {
    const doc = {
      agentic: '0.1',
      nodes: { a: { type: 'tool' } },
      architecture: { a: { role: 'component', source_url } },
    };
    expect(validateStructure(doc)).toBe(valid);
    expect(validateModelSections(doc).valid).toBe(valid);
    expect(validate(doc).valid).toBe(valid);
  });

  it('rejects unsafe objects and arrays without invoking accessors', () => {
    const get = vi.fn(() => true);
    const getter = Object.defineProperty({}, 'a', { enumerable: true, get });
    const inherited = Object.assign(Object.create({ views: view({}).views }), { agentic: '0.1' });
    const cyclic: Record<string, unknown> = {};
    cyclic.a = cyclic;
    for (const sections of [
      inherited,
      { tags: getter },
      { tags: cyclic },
      { tags: { [Symbol('id')]: [] } },
      { tags: Object.defineProperty({}, 'a', { value: [] }) },
      { tags: JSON.parse('{"__proto__":[]}') },
      { architecture: { ['prototype']: { role: 'component' } } },
      view({ nodes: new Array(1) }),
      view({ nodes: Object.assign(['a'], { x: 1 }) }),
      view({ nodes: Object.defineProperty(['a'], '0', { enumerable: true, get }) }),
      view({ positions: new Map([['a', [1, 2]]]) }),
    ]) {
      expect(validateModelSections(sections, idGraph).valid).toBe(false);
    }
    expect(validate({ agentic: '0.1', tags: getter }).valid).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(
      validateModelSections(
        view({ positions: Object.assign(Object.create(null), { a: [1, 2] }) }),
        idGraph,
      ).valid,
    ).toBe(true);
  });

  it('enforces collection and aggregate limits even with shared array references', () => {
    const nodeIds = Array.from({ length: 2000 }, (_, i) => `node-${i}`);
    const makeViews = (count: number) => ({
      views: Object.fromEntries(
        Array.from({ length: count }, (_, i) => [
          `view-${i}`,
          { name: 'Saved view', nodes: nodeIds },
        ]),
      ),
    });
    expect(validateModelSections(makeViews(9), { nodeIds, edgeIds: [] }).valid).toBe(true);
    expect(validateModelSections(makeViews(10), { nodeIds, edgeIds: [] }).errors[0]).toContain(
      '20000 total entries',
    );
    expect(
      validateModelSections(view({ nodes: [...nodeIds, 'extra'] }), { nodeIds, edgeIds: [] })
        .errors[0],
    ).toContain('2000 items');
    expect(validateModelSections(makeViews(65), { nodeIds, edgeIds: [] }).errors[0]).toContain(
      '64 properties',
    );
  });
});

it('checks source links in browsers without URL.canParse', () => {
  const OriginalURL = URL;
  const LegacyURL = class extends OriginalURL {};
  Object.defineProperty(LegacyURL, 'canParse', { value: undefined });
  vi.stubGlobal('URL', LegacyURL);
  try {
    const check = (source_url: string) =>
      validateModelSections({
        nodes: { a: { type: 'tool' } },
        architecture: { a: { role: 'component', source_url } },
      }).valid;
    expect(check('https://example.com/source')).toBe(true);
    expect(check('https://example.com:99999/source')).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
