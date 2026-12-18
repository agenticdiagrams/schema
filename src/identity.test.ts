import { describe, expect, it } from 'vitest';
import { validateIdentities } from './identity';
import { validate } from './index';

const agentic = '0.1';
const aToB = { from: 'a', to: 'b' };
const nodes = { a: { type: 'agent' }, b: { type: 'tool' } };

function withSteps(...steps: unknown[]) {
  return { flow: { name: 'Flow', steps } };
}

describe('stable connection and step IDs', () => {
  it('treats undefined optional properties like omissions but rejects null', () => {
    const doc = {
      agentic,
      nodes,
      edges: [
        { ...aToB, id: undefined },
        { ...aToB, id: 'search' },
      ],
      scenarios: withSteps(
        { ...aToB, id: undefined, edge: undefined },
        { ...aToB, nodes: undefined, edge: 'search' },
      ),
    };
    expect(validate(doc)).toEqual({ valid: true, errors: [] });
    expect(validateIdentities({ edges: [{ ...aToB, id: null }] }).valid).toBe(false);
  });

  it('accepts legacy parallel lines and repeated unbound steps', () => {
    const search = { ...aToB, label: 'Search' };
    const doc = {
      agentic,
      nodes,
      edges: [search, { ...search }],
      scenarios: withSteps({ ...search }, { ...search }, { nodes: ['a'] }),
    };

    expect(validate(doc)).toEqual({ valid: true, errors: [] });
  });

  it('resolves top-level and inline edges in the same namespace and accepts repeated references', () => {
    const doc = {
      agentic,
      nodes: {
        ...nodes,
        a: { ...nodes.a, edges: [{ id: 'retry', to: 'b', label: 'Search' }] },
      },
      edges: [{ ...aToB, id: 'initial', label: 'Search' }],
      scenarios: withSteps(
        { ...aToB, id: 'attempt_1', edge: 'initial' },
        { ...aToB, id: 'attempt_2', edge: 'retry' },
        { ...aToB, id: 'attempt_3', edge: 'retry' },
      ),
    };

    expect(validate(doc)).toEqual({ valid: true, errors: [] });
  });

  it('accepts mixed IDs, legacy endpoints and highlight steps with their own IDs', () => {
    const doc = {
      agentic,
      nodes: { ...nodes, a: { ...nodes.a, edges: [{ to: 'b' }] } },
      edges: [aToB, { ...aToB, id: 'retry' }],
      scenarios: withSteps(
        aToB,
        { ...aToB, edge: 'retry' },
        { ...aToB, id: 'retry', edge: 'retry' },
        { id: 'intro', nodes: ['a'] },
      ),
    };

    expect(validate(doc)).toEqual({ valid: true, errors: [] });
  });

  it('reports both paths when a top-level and an inline connection share an ID', () => {
    const doc = {
      agentic,
      nodes: {
        'a/~': { type: 'agent', edges: [{ to: 'a/~' }, { id: 'shared', to: 'a/~' }] },
        b: nodes.b,
      },
      edges: [{ id: 'shared', from: 'b', to: 'a/~' }],
    };
    const result = validate(doc);

    expect(result.valid).toBe(false);
    expect(result.errors.join('\n')).toContain('/edges/0/id');
    expect(result.errors.join('\n')).toContain('/nodes/a~1~0/edges/1/id');
  });

  it('rejects duplicates within a scenario and allows the same ID in different scenarios', () => {
    const start = { id: 'start', nodes: ['a'] };
    const doc = {
      agentic,
      nodes,
      scenarios: {
        'a/~': { name: 'First flow', steps: [start] },
        another: { name: 'Second flow', steps: [start] },
      },
    };

    expect(validate(doc)).toEqual({ valid: true, errors: [] });

    doc.scenarios['a/~'].steps.push({ ...start, nodes: ['b'] });
    const result = validate(doc);

    expect(result.valid).toBe(false);
    expect(result.errors.join('\n')).toContain('/scenarios/a~1~0/steps/0/id');
    expect(result.errors.join('\n')).toContain('/scenarios/a~1~0/steps/1/id');
    expect(result.errors.join('\n')).not.toContain('/scenarios/another/');
  });

  it('reports a misspelled reference even when lines with and without IDs match the endpoints', () => {
    const result = validate({
      agentic,
      nodes,
      edges: [aToB, { ...aToB, id: 'retry' }],
      scenarios: withSteps({ ...aToB, edge: 'rety' }),
    });

    expect(result.valid).toBe(false);
    expect(result.errors.join('\n')).toContain('/scenarios/flow/steps/0/edge');
  });

  it('rejects an edge reference on a highlight and a misspelled reference field', () => {
    for (const step of [
      { nodes: ['a', 'b'], edge: 'retry' },
      { ...aToB, edeg: 'retry' },
    ]) {
      const result = validate({
        agentic,
        nodes,
        edges: [{ ...aToB, id: 'retry' }],
        scenarios: withSteps(step),
      });

      expect(result.valid).toBe(false);
      expect(result.errors.join('\n')).toContain('/scenarios/flow/steps/0');
    }
  });

  it('accepts a self-loop and a reference to a separately declared reverse connection', () => {
    const bToA = { from: 'b', to: 'a' };
    const self = { from: 'a', to: 'a' };
    const doc = {
      agentic,
      nodes,
      edges: [
        { ...aToB, id: 'request' },
        { ...bToA, id: 'response' },
        { ...self, id: 'loop' },
      ],
      scenarios: withSteps(
        { ...bToA, edge: 'response', type: 'return' },
        { ...self, edge: 'loop' },
      ),
    };

    expect(validate(doc)).toEqual({ valid: true, errors: [] });
  });

  it('rejects a reversed reference even with two arrowheads and either endpoint mismatching', () => {
    for (const endpoints of [
      { from: 'b', to: 'a' },
      { from: 'c', to: 'b' },
      { from: 'a', to: 'c' },
    ]) {
      const result = validate({
        agentic,
        nodes: { ...nodes, c: { type: 'agent' } },
        edges: [
          { ...aToB, id: 'request', arrows: 'both' },
          { from: 'b', to: 'a', id: 'first-response' },
          { from: 'b', to: 'a', id: 'second-response' },
        ],
        scenarios: withSteps({ ...endpoints, edge: 'request' }),
      });

      expect(result.valid).toBe(false);
      expect(result.errors.join('\n')).toContain('/scenarios/flow/steps/0/edge');
    }
  });

  it('accepts 256 UTF-8 bytes and preserves printable Unicode and interior spaces', () => {
    for (const id of ['😀'.repeat(64), 'await résumé 😀', 'constructor']) {
      const doc = {
        agentic,
        nodes,
        edges: [{ ...aToB, id }],
        scenarios: withSteps({ ...aToB, id, edge: id }),
      };

      expect(validate(doc)).toEqual({ valid: true, errors: [] });
    }
  });

  it.each([
    ['empty', ''],
    ['blank', '  '],
    ['slash', 'a/b'],
    ['dot', '.'],
    ['double dot', '..'],
    ['reserved name', '__connection__'],
    ['ASCII control', 'a\u0000b'],
    ['ASCII delete', 'a\u007fb'],
    ['lone high surrogate', 'a\ud800b'],
    ['lone low surrogate', 'a\udc00b'],
    ['over 256 UTF-8 bytes', '😀'.repeat(64) + 'a'],
  ])('rejects a %s ID in each identity field', (_case, id) => {
    const doc = {
      agentic,
      nodes: { ...nodes, a: { ...nodes.a, edges: [{ id, to: 'b' }] } },
      edges: [{ ...aToB, id }],
      scenarios: withSteps({ ...aToB, id, edge: id }),
    };
    const result = validate(doc);

    expect(result.valid).toBe(false);
    const errors = result.errors.join('\n');
    expect(errors).toContain('/edges/0/id');
    expect(errors).toContain('/nodes/a/edges/0/id');
    expect(errors).toContain('/scenarios/flow/steps/0/id');
    expect(errors).toContain('/scenarios/flow/steps/0/edge');
  });
});

describe('identity validation on its own', () => {
  it('ignores unrelated malformed entries and reports identity errors at their original paths', () => {
    const doc = {
      agentic,
      nodes: { broken: null, a: { edges: false }, b: { edges: [null] } },
      edges: [null, { ...aToB, id: 'existing' }],
      scenarios: { broken: null, ...withSteps(null, { ...aToB, edge: 'missing' }) },
    };

    expect(validate(doc).valid).toBe(false);
    const result = validateIdentities(doc);

    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('/scenarios/flow/steps/1/edge');
  });

  it('is tolerant of non-documents and malformed collection containers', () => {
    for (const doc of [
      null,
      false,
      [],
      { agentic, nodes: [], edges: {}, scenarios: 'broken' },
      { agentic, scenarios: { flow: { steps: {} } } },
    ]) {
      expect(validate(doc).valid).toBe(false);
      expect(validateIdentities(doc)).toEqual({ valid: true, errors: [] });
    }
  });
});
