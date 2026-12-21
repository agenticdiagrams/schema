import { describe, expect, it, vi } from 'vitest';
import validFixture from '../examples/namespaced-extensions.json';
import invalidFixture from './fixtures/invalid-extensions.json';
import unsafeFixture from './fixtures/unsafe-extensions.json';
import { validateExtensions } from './extensions';
import { validate } from './validate';

const namespace = 'com.example';
const map = (value: unknown) => ({ [namespace]: value });
const document = (value: unknown) => ({ agentic: '0.1', extensions: map(value) });

describe('portable extensions', () => {
  it('rejects inherited maps and sparse edge collections before structural validation', () => {
    const inherited = Object.assign(Object.create({ extensions: map('x'.repeat(17000)) }), {
      agentic: '0.1',
    });
    expect(validate(inherited).valid).toBe(false);
    expect(validateExtensions({ edges: new Array(2500000) }).valid).toBe(false);
  });

  it('accepts all placements and preserves the input', () => {
    const before = structuredClone(validFixture);
    expect(validateExtensions(validFixture).valid).toBe(true);
    expect(validate(validFixture).valid).toBe(true);
    expect(validFixture).toEqual(before);

    const edited = structuredClone(validFixture);
    edited.scenarios.query.steps[0].edge = 'search-response';
    expect(validate(edited).errors[0]).toContain('must match the directed connection');
  });

  it('rejects invalid namespaces and deeply nested unsafe keys', () => {
    expect(validate(invalidFixture).errors[0]).toMatch(/^\/extensions: .*reverse-domain/);
    expect(validate(unsafeFixture).errors[0]).toMatch(/^\/nodes\/planner\/extensions: .*unsafe/);
    const injected: unknown = JSON.parse('{"__proto__":{"injected":true}}');
    expect(validate(document([injected])).errors[0]).toContain('unsafe');
    expect(Object.hasOwn(Object.prototype, 'injected')).toBe(false);
    expect(validate(document([{ prototype: 1 }])).valid).toBe(false);

    for (const key of [
      'single',
      'a..b',
      'a.-b',
      'a.b-',
      'a.b\n',
      'a.b_c',
      'a.é',
      `a.${'x'.repeat(64)}`,
    ]) {
      expect(validate({ agentic: '0.1', extensions: { [key]: null } }).valid, key).toBe(false);
    }
    expect(validate({ agentic: '0.1', extensions: { 'io.example-team': null } }).valid).toBe(true);
  });

  it('checks map shapes in document-shaped subsets and escapes pointer keys', () => {
    const locations = [
      [{ extensions: undefined }, '/extensions'],
      [{ nodes: { 'a/~/': { extensions: [] } } }, '/nodes/a~1~0~1/extensions'],
      [{ nodes: { a: { edges: [{ extensions: true }] } } }, '/nodes/a/edges/0/extensions'],
      [{ edges: [{ extensions: null }] }, '/edges/0/extensions'],
      [{ scenarios: { a: { extensions: 'inline' } } }, '/scenarios/a/extensions'],
    ] as const;
    for (const [input, path] of locations) {
      expect(validateExtensions(input).errors[0]).toBe(
        `${path}: extensions must be a plain object`,
      );
    }
    expect(validate({ agentic: '0.1', diagram: { extensions: {} } }).valid).toBe(false);
    expect(
      validate({
        agentic: '0.1',
        scenarios: { s: { name: 's', steps: [{ nodes: ['x'], extensions: {} }] } },
      }).valid,
    ).toBe(false);
  });

  it('rejects non-JSON input without invoking extension getters or serializers', () => {
    const accessor = vi.fn(() => 'getter');
    const serializer = vi.fn(() => 'serialized');
    const sparse = new Array(1);
    const arrayWithExtraKey = Object.assign([1], { extra: 2 });
    const cycle: unknown[] = [];
    cycle.push(cycle);
    const disallowed = [
      undefined,
      NaN,
      Infinity,
      -Infinity,
      3n,
      Symbol('private'),
      () => 4,
      new Date(),
      new Map(),
      new Set(),
      new Uint8Array(),
      sparse,
      arrayWithExtraKey,
      cycle,
      { [Symbol('private')]: 1 },
      Object.defineProperty({}, 'hidden', { value: 1 }),
      {
        get value() {
          return accessor();
        },
      },
      { toJSON: serializer },
    ];
    for (const value of disallowed) expect(validate(document(value)).valid).toBe(false);
    expect(accessor).not.toHaveBeenCalled();
    expect(serializer).not.toHaveBeenCalled();

    const aliased = Object.assign(Object.create(null), { role: 'viewer' });
    expect(validate(document([aliased, aliased])).valid).toBe(true);
  });

  it('bounds depth, entry counts and UTF-8 key size', () => {
    const nested = (levels: number) =>
      Array.from({ length: levels }).reduce<unknown>((value) => [value], null);
    expect(validate(document(nested(8))).valid).toBe(true);
    expect(validate(document(nested(9))).errors[0]).toContain('depth 8');

    const entries = (count: number, prefix = '') =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`${prefix}${i}`, null]));
    expect(validate(document(entries(64))).valid).toBe(true);
    expect(validate(document(entries(65))).valid).toBe(false);
    expect(validate(document(Array(64).fill(null))).valid).toBe(true);
    expect(validate(document(Array(65).fill(null))).valid).toBe(false);
    expect(validate({ agentic: '0.1', extensions: entries(32, 'example.ns') }).valid).toBe(true);
    expect(validate({ agentic: '0.1', extensions: entries(33, 'example.ns') }).valid).toBe(false);
    expect(validate(document({ ['é'.repeat(64)]: true })).valid).toBe(true);
    expect(validate(document({ ['é'.repeat(65)]: true })).errors[0]).toContain('128 UTF-8 bytes');
  });

  it('counts compact JSON bytes per map and across aliased maps', () => {
    const mapOverhead = JSON.stringify(map('')).length;
    const fullMap = map('x'.repeat(16 * 1024 - mapOverhead));
    expect(validateExtensions({ extensions: fullMap }).valid).toBe(true);
    expect(validate(document('x'.repeat(16 * 1024 - mapOverhead + 1))).errors[0]).toContain(
      '16 KiB',
    );
    expect(validate(document('é'.repeat(9 * 1024))).errors[0]).toContain('16 KiB');
    expect(validate(document('\n'.repeat(9 * 1024))).errors[0]).toContain('16 KiB');

    const fourMaps = {
      extensions: fullMap,
      nodes: { a: { extensions: fullMap, edges: [{ extensions: fullMap }] } },
      edges: [{ extensions: fullMap }],
    };
    expect(validateExtensions(fourMaps).valid).toBe(true);
    const result = validateExtensions({ ...fourMaps, scenarios: { a: { extensions: {} } } });
    expect(result.errors[0]).toMatch(/^\/scenarios\/a\/extensions: .*64 KiB/);
  });
});
