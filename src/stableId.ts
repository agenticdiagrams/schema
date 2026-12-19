const textEncoder = new TextEncoder();
const invalidIdCharacter = /[/\u0000-\u001f\u007f-\u009f\uD800-\uDFFF]/u;

export const invalidIdMessage =
  'must be a nonblank ID of at most 256 UTF-8 bytes, without slashes, control characters, lone surrogates or reserved names';

export function isStableId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 256 &&
    value.trim().length > 0 &&
    textEncoder.encode(value).length <= 256 &&
    !invalidIdCharacter.test(value) &&
    value !== '.' &&
    value !== '..' &&
    !(value.length >= 4 && value.startsWith('__') && value.endsWith('__'))
  );
}
