import { expect, test } from 'vitest';
import { modernPasswordHash, verifyProtectionPassword } from '../password';

// Reference values generated with OpenSSL for MD4 / WHIRLPOOL and with an RFC 1319
// implementation for MD2, using the ECMA-376 scheme
// (salt + UTF-16LE password, then spinCount iterations of H(hash + LE32(i))).
test('MD5 password hash matches the reference chain', async () => {
  expect(await modernPasswordHash('abc', 'MD5', 'c2FsdA==', 10)).toBe('l7yBqk7a9KIfw/4XNYwFfA==');
});

test('MD2 password hash matches the reference chain', async () => {
  expect(await modernPasswordHash('abc', 'MD2', 'c2FsdA==', 10)).toBe('T4JWTl5bqSUC9utHLc9+ZQ==');
  expect(await modernPasswordHash('hello', 'MD2', 'dGVzdA==', 100)).toBe(
    'Q8AObfDUhz4AuDBozJwH9w==',
  );
});

test('MD4 password hash matches the reference chain', async () => {
  expect(await modernPasswordHash('abc', 'MD4', 'c2FsdA==', 10)).toBe('yPl6C5CVWIW8bw6nOMsCdg==');
  expect(await modernPasswordHash('hello', 'MD4', 'dGVzdA==', 100)).toBe(
    '98145aEdFfOGi5du57krzQ==',
  );
});

test('WHIRLPOOL password hash matches the reference chain', async () => {
  expect(await modernPasswordHash('abc', 'WHIRLPOOL', 'c2FsdA==', 10)).toBe(
    'ulM3eK2gzcELAKWKDVysUwRHzrv9rcvasyxpNC7N/+R59SJDtr+6U9w2pt4pgRPK9wY8XHFALKSf5/bvoA0sgQ==',
  );
  expect(await modernPasswordHash('hello', 'WHIRLPOOL', 'dGVzdA==', 100)).toBe(
    'Cd5ZyzyCc8tu8W7QzREEO9PUqM/JnYadqKTG0vN/Lpp/UxSjweC6mz5t0sItgDlY4R6DYF+DpKj18uJ98fL++w==',
  );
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

test('verifyProtectionPassword accepts MD2, MD4 and WHIRLPOOL hashes', async () => {
  const cases = [
    'MD2$10$c2FsdA==$T4JWTl5bqSUC9utHLc9+ZQ==',
    'MD4$10$c2FsdA==$yPl6C5CVWIW8bw6nOMsCdg==',
    'WHIRLPOOL$10$c2FsdA==$ulM3eK2gzcELAKWKDVysUwRHzrv9rcvasyxpNC7N/+R59SJDtr+6U9w2pt4pgRPK9wY8XHFALKSf5/bvoA0sgQ==',
  ];
  for (const stored of cases) {
    expect(await verifyProtectionPassword(stored, 'abc')).toBe(true);
    expect(await verifyProtectionPassword(stored, 'wrong')).toBe(false);
  }
});
