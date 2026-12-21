import { expect, test } from 'vitest';
import { md5, ripemd160 } from '../hash';

function hexOf(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

test('MD5 matches known vectors', () => {
  const asUtf8 = (s: string) => new TextEncoder().encode(s);
  expect(hexOf(md5(asUtf8('')))).toBe('d41d8cd98f00b204e9800998ecf8427e');
  expect(hexOf(md5(asUtf8('a')))).toBe('0cc175b9c0f1b6a831c399e269772661');
  expect(hexOf(md5(asUtf8('abc')))).toBe('900150983cd24fb0d6963f7d28e17f72');
  expect(hexOf(md5(asUtf8('message digest')))).toBe('f96b697d7cb7938d525a2f31aaf161d0');
  expect(hexOf(md5(asUtf8('abcdefghijklmnopqrstuvwxyz')))).toBe('c3fcd3d76192e4007dfb496cca67e13b');
});

test('RIPEMD-160 matches known vectors', () => {
  const asUtf8 = (s: string) => new TextEncoder().encode(s);
  expect(hexOf(ripemd160(asUtf8('')))).toBe('9c1185a5c5e9fc54612808977ee8f548b2258d31');
  expect(hexOf(ripemd160(asUtf8('a')))).toBe('0bdc9d2d256b3ee9daae347be6f4dc835a467ffe');
  expect(hexOf(ripemd160(asUtf8('abc')))).toBe('8eb208f7e05d987a9b044a8e98c6b087f15a0bfc');
  expect(hexOf(ripemd160(asUtf8('message digest')))).toBe(
    '5d0689ef49d2fae572b881b123a85ffa21595f36',
  );
  expect(hexOf(ripemd160(asUtf8('abcdefghijklmnopqrstuvwxyz')))).toBe(
    'f71c27109c692c1b56bbdceb5b9d2865b3708dbc',
  );
});
