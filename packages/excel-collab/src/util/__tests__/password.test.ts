import { expect, test } from 'vitest';
import { modernPasswordHash, verifyProtectionPassword } from '../password';

// Reference values generated with node:crypto using the ECMA-376 scheme
// (salt + UTF-16LE password, then spinCount iterations of H(hash + LE32(i))).
test('MD5 password hash matches the reference chain', async () => {
  expect(await modernPasswordHash('abc', 'MD5', 'c2FsdA==', 10)).toBe('l7yBqk7a9KIfw/4XNYwFfA==');
});

test('RIPEMD-160 password hash matches the reference chain', async () => {
  expect(await modernPasswordHash('abc', 'RIPEMD-160', 'c2FsdA==', 10)).toBe(
    'ZFLLmR0M8s7wQMRbbtaxlG72lf0=',
  );
  expect(await modernPasswordHash('hello', 'RIPEMD-160', 'dGVzdA==', 100)).toBe(
    'mBuI/3PtCNUDU75hjyEfrZ/LMZk=',
  );
});

test('verifyProtectionPassword accepts correct legacy-algorithm passwords', async () => {
  const md5 = 'MD5$10$c2FsdA==$l7yBqk7a9KIfw/4XNYwFfA==';
  expect(await verifyProtectionPassword(md5, 'abc')).toBe(true);
  expect(await verifyProtectionPassword(md5, 'wrong')).toBe(false);

  const ripemd = 'RIPEMD-160$10$c2FsdA==$ZFLLmR0M8s7wQMRbbtaxlG72lf0=';
  expect(await verifyProtectionPassword(ripemd, 'abc')).toBe(true);
  expect(await verifyProtectionPassword(ripemd, 'wrong')).toBe(false);
});
