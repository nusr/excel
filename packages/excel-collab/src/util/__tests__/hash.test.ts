import { expect, test } from 'vitest';
import { md2, md4, md5, ripemd160, whirlpool } from '../hash';

function hexOf(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

const asUtf8 = (s: string) => new TextEncoder().encode(s);

test('MD2 matches RFC 1319 vectors', () => {
  const vectors: Array<[string, string]> = [
    ['', '8350e5a3e24c153df2275c9f80692773'],
    ['a', '32ec01ec4a6dac72c0ab96fb34c0b5d1'],
    ['abc', 'da853b0d3f88d99b30283a69e6ded6bb'],
    ['message digest', 'ab4f496bfb2a530b219ff33031fe06b0'],
    ['abcdefghijklmnopqrstuvwxyz', '4e8ddff3650292ab5a4108c3aa47940b'],
    [
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
      'da33def2a42df13975352846c30338cd',
    ],
    ['1234567890'.repeat(8), 'd5976f79d83d3a0dc9806c3c66f3efd8'],
  ];
  for (const [input, digest] of vectors) {
    expect(hexOf(md2(asUtf8(input)))).toBe(digest);
  }
});

test('MD4 matches RFC 1320 vectors', () => {
  const vectors: Array<[string, string]> = [
    ['', '31d6cfe0d16ae931b73c59d7e0c089c0'],
    ['a', 'bde52cb31de33e46245e05fbdbd6fb24'],
    ['abc', 'a448017aaf21d8525fc10ae87aa6729d'],
    ['message digest', 'd9130a8164549fe818874806e1c7014b'],
    ['abcdefghijklmnopqrstuvwxyz', 'd79e1c308aa5bbcdeea8ed63df412da9'],
    [
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
      '043f8582f241db351ce627e153e7f0e4',
    ],
    ['1234567890'.repeat(8), 'e33b4ddc9c38f2199c3e7b164fcc0536'],
  ];
  for (const [input, digest] of vectors) {
    expect(hexOf(md4(asUtf8(input)))).toBe(digest);
  }
});

test('WHIRLPOOL matches NIST vectors', () => {
  const vectors: Array<[string, string]> = [
    [
      '',
      '19fa61d75522a4669b44e39c1d2e1726c530232130d407f89afee0964997f7a73e83be698b288febcf88e3e03c4f0757ea8964e59b63d93708b138cc42a66eb3',
    ],
    [
      'a',
      '8aca2602792aec6f11a67206531fb7d7f0dff59413145e6973c45001d0087b42d11bc645413aeff63a42391a39145a591a92200d560195e53b478584fdae231a',
    ],
    [
      'abc',
      '4e2448a4c6f486bb16b6562c73b4020bf3043e3a731bce721ae1b303d97e6d4c7181eebdb6c57e277d0e34957114cbd6c797fc9d95d8b582d225292076d4eef5',
    ],
    [
      'message digest',
      '378c84a4126e2dc6e56dcc7458377aac838d00032230f53ce1f5700c0ffb4d3b8421557659ef55c106b4b52ac5a4aaa692ed920052838f3362e86dbd37a8903e',
    ],
    [
      'abcdefghijklmnopqrstuvwxyz',
      'f1d754662636ffe92c82ebb9212a484a8d38631ead4238f5442ee13b8054e41b08bf2a9251c30b6a0b8aae86177ab4a6f68f673e7207865d5d9819a3dba4eb3b',
    ],
    [
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
      'dc37e008cf9ee69bf11f00ed9aba26901dd7c28cdec066cc6af42e40f82f3a1e08eba26629129d8fb7cb57211b9281a65517cc879d7b962142c65f5a7af01467',
    ],
    [
      '1234567890'.repeat(8),
      '466ef18babb0154d25b9d38a6414f5c08784372bccb204d6549c4afadb6014294d5bd8df2a6c44e538cd047b2681a51a2c60481e88c5a20b2c2a80cf3a9a083b',
    ],
  ];
  for (const [input, digest] of vectors) {
    expect(hexOf(whirlpool(asUtf8(input)))).toBe(digest);
  }
});

test('MD5 matches known vectors', () => {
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
