/**
 * Digest algorithms that neither WebCrypto nor @noble/hashes provides, implemented from
 * their specifications: MD2 (RFC 1319), MD4 (RFC 1320) and WHIRLPOOL (ISO/IEC 10118-3).
 * The MD2 checksum structure was cross-checked against `js-md2` (MIT, copyright (c)
 * 2014-2026 Chen Yi-Cyuan); the WHIRLPOOL table generation and round function follow the
 * MIT-licensed `whirlpool-hash` reference implementation (copyright (c) 2015 nf404).
 */

// prettier-ignore
const MD2_S = new Uint8Array([
  0x29, 0x2e, 0x43, 0xc9, 0xa2, 0xd8, 0x7c, 0x01, 0x3d, 0x36, 0x54, 0xa1, 0xec, 0xf0, 0x06, 0x13,
  0x62, 0xa7, 0x05, 0xf3, 0xc0, 0xc7, 0x73, 0x8c, 0x98, 0x93, 0x2b, 0xd9, 0xbc, 0x4c, 0x82, 0xca,
  0x1e, 0x9b, 0x57, 0x3c, 0xfd, 0xd4, 0xe0, 0x16, 0x67, 0x42, 0x6f, 0x18, 0x8a, 0x17, 0xe5, 0x12,
  0xbe, 0x4e, 0xc4, 0xd6, 0xda, 0x9e, 0xde, 0x49, 0xa0, 0xfb, 0xf5, 0x8e, 0xbb, 0x2f, 0xee, 0x7a,
  0xa9, 0x68, 0x79, 0x91, 0x15, 0xb2, 0x07, 0x3f, 0x94, 0xc2, 0x10, 0x89, 0x0b, 0x22, 0x5f, 0x21,
  0x80, 0x7f, 0x5d, 0x9a, 0x5a, 0x90, 0x32, 0x27, 0x35, 0x3e, 0xcc, 0xe7, 0xbf, 0xf7, 0x97, 0x03,
  0xff, 0x19, 0x30, 0xb3, 0x48, 0xa5, 0xb5, 0xd1, 0xd7, 0x5e, 0x92, 0x2a, 0xac, 0x56, 0xaa, 0xc6,
  0x4f, 0xb8, 0x38, 0xd2, 0x96, 0xa4, 0x7d, 0xb6, 0x76, 0xfc, 0x6b, 0xe2, 0x9c, 0x74, 0x04, 0xf1,
  0x45, 0x9d, 0x70, 0x59, 0x64, 0x71, 0x87, 0x20, 0x86, 0x5b, 0xcf, 0x65, 0xe6, 0x2d, 0xa8, 0x02,
  0x1b, 0x60, 0x25, 0xad, 0xae, 0xb0, 0xb9, 0xf6, 0x1c, 0x46, 0x61, 0x69, 0x34, 0x40, 0x7e, 0x0f,
  0x55, 0x47, 0xa3, 0x23, 0xdd, 0x51, 0xaf, 0x3a, 0xc3, 0x5c, 0xf9, 0xce, 0xba, 0xc5, 0xea, 0x26,
  0x2c, 0x53, 0x0d, 0x6e, 0x85, 0x28, 0x84, 0x09, 0xd3, 0xdf, 0xcd, 0xf4, 0x41, 0x81, 0x4d, 0x52,
  0x6a, 0xdc, 0x37, 0xc8, 0x6c, 0xc1, 0xab, 0xfa, 0x24, 0xe1, 0x7b, 0x08, 0x0c, 0xbd, 0xb1, 0x4a,
  0x78, 0x88, 0x95, 0x8b, 0xe3, 0x63, 0xe8, 0x6d, 0xe9, 0xcb, 0xd5, 0xfe, 0x3b, 0x00, 0x1d, 0x39,
  0xf2, 0xef, 0xb7, 0x0e, 0x66, 0x58, 0xd0, 0xe4, 0xa6, 0x77, 0x72, 0xf8, 0xeb, 0x75, 0x4b, 0x0a,
  0x31, 0x44, 0x50, 0xb4, 0x8f, 0xed, 0x1f, 0x1a, 0xdb, 0x99, 0x8d, 0x33, 0x9f, 0x11, 0x83, 0x14,
]);

/** MD2 digest (RFC 1319). */
export function md2(input: Uint8Array): Uint8Array {
  const padLength = 16 - (input.length % 16);
  const message = new Uint8Array(input.length + padLength + 16);
  message.set(input);
  message.fill(padLength, input.length, input.length + padLength);
  const state = new Uint8Array(48);
  const checksum = new Uint8Array(16);
  let last = 0;
  const compress = (block: Uint8Array, offset: number) => {
    for (let i = 0; i < 16; i++) {
      state[16 + i] = block[offset + i];
      state[32 + i] = block[offset + i] ^ state[i];
    }
    let t = 0;
    for (let round = 0; round < 18; round++) {
      for (let i = 0; i < 48; i++) state[i] = t = state[i] ^ MD2_S[t];
      t = (t + round) & 0xff;
    }
  };
  for (let offset = 0; offset < message.length - 16; offset += 16) {
    for (let i = 0; i < 16; i++) {
      checksum[i] ^= MD2_S[message[offset + i] ^ last];
      last = checksum[i];
    }
    compress(message, offset);
  }
  compress(checksum, 0);
  return state.slice(0, 16);
}

function rotateLeft(value: number, bits: number): number {
  return (value << bits) | (value >>> (32 - bits));
}

const MD4_F = (x: number, y: number, z: number) => (x & y) | (~x & z);
const MD4_G = (x: number, y: number, z: number) => (x & y) | (x & z) | (y & z);
const MD4_H = (x: number, y: number, z: number) => x ^ y ^ z;

// prettier-ignore
const MD4_ROUND2_ORDER = [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15];
// prettier-ignore
const MD4_ROUND3_ORDER = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];

/** MD4 digest (RFC 1320). */
export function md4(input: Uint8Array): Uint8Array {
  const bitLength = input.length * 8;
  const total = (((input.length + 8) >> 6) + 1) * 64;
  const message = new Uint8Array(total);
  message.set(input);
  message[input.length] = 0x80;
  const low = bitLength >>> 0;
  const high = Math.floor(bitLength / 0x100000000) >>> 0;
  const lengthOffset = total - 8;
  for (let i = 0; i < 4; i++) {
    message[lengthOffset + i] = (low >>> (i * 8)) & 0xff;
    message[lengthOffset + 4 + i] = (high >>> (i * 8)) & 0xff;
  }
  let a = 0x67452301;
  let b = 0xefcdab89;
  let c = 0x98badcfe;
  let d = 0x10325476;
  const words = Array.from({ length: 16 }, () => 0);
  const round1 = [3, 7, 11, 19];
  const round2 = [3, 5, 9, 13];
  const round3 = [3, 9, 11, 15];
  for (let offset = 0; offset < total; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const index = offset + i * 4;
      words[i] =
        message[index] |
        (message[index + 1] << 8) |
        (message[index + 2] << 16) |
        (message[index + 3] << 24);
    }
    const [aa, bb, cc, dd] = [a, b, c, d];
    for (let i = 0; i < 16; i += 4) {
      a = rotateLeft((a + MD4_F(b, c, d) + words[i]) | 0, round1[0]);
      d = rotateLeft((d + MD4_F(a, b, c) + words[i + 1]) | 0, round1[1]);
      c = rotateLeft((c + MD4_F(d, a, b) + words[i + 2]) | 0, round1[2]);
      b = rotateLeft((b + MD4_F(c, d, a) + words[i + 3]) | 0, round1[3]);
    }
    for (let i = 0; i < 16; i += 4) {
      a = rotateLeft((a + MD4_G(b, c, d) + words[MD4_ROUND2_ORDER[i]] + 0x5a827999) | 0, round2[0]);
      d = rotateLeft(
        (d + MD4_G(a, b, c) + words[MD4_ROUND2_ORDER[i + 1]] + 0x5a827999) | 0,
        round2[1],
      );
      c = rotateLeft(
        (c + MD4_G(d, a, b) + words[MD4_ROUND2_ORDER[i + 2]] + 0x5a827999) | 0,
        round2[2],
      );
      b = rotateLeft(
        (b + MD4_G(c, d, a) + words[MD4_ROUND2_ORDER[i + 3]] + 0x5a827999) | 0,
        round2[3],
      );
    }
    for (let i = 0; i < 16; i += 4) {
      a = rotateLeft((a + MD4_H(b, c, d) + words[MD4_ROUND3_ORDER[i]] + 0x6ed9eba1) | 0, round3[0]);
      d = rotateLeft(
        (d + MD4_H(a, b, c) + words[MD4_ROUND3_ORDER[i + 1]] + 0x6ed9eba1) | 0,
        round3[1],
      );
      c = rotateLeft(
        (c + MD4_H(d, a, b) + words[MD4_ROUND3_ORDER[i + 2]] + 0x6ed9eba1) | 0,
        round3[2],
      );
      b = rotateLeft(
        (b + MD4_H(c, d, a) + words[MD4_ROUND3_ORDER[i + 3]] + 0x6ed9eba1) | 0,
        round3[3],
      );
    }
    a = (a + aa) | 0;
    b = (b + bb) | 0;
    c = (c + cc) | 0;
    d = (d + dd) | 0;
  }
  const output = new Uint8Array(16);
  [a, b, c, d].forEach((word, index) => {
    for (let i = 0; i < 4; i++) output[index * 4 + i] = (word >>> (i * 8)) & 0xff;
  });
  return output;
}

const WHIRLPOOL_E = [
  0x1, 0xb, 0x9, 0xc, 0xd, 0x6, 0xf, 0x3, 0xe, 0x8, 0x7, 0x4, 0xa, 0x2, 0x5, 0x0,
];
const WHIRLPOOL_R = [
  0x7, 0xc, 0xb, 0xd, 0xe, 0x4, 0x9, 0xf, 0x6, 0x3, 0x8, 0xa, 0x2, 0x5, 0x1, 0x0,
];
const WHIRLPOOL_THETA = [1, 1, 4, 1, 8, 5, 2, 9];

type WhirlpoolTables = { tables: number[][]; roundConstants: number[] };

let whirlpoolTables: WhirlpoolTables | undefined;

function buildWhirlpoolTables(): WhirlpoolTables {
  const inverse = Array.from({ length: 16 }, () => 0);
  const sbox = Array.from({ length: 256 }, () => 0);
  for (let i = 0; i < 16; i++) inverse[WHIRLPOOL_E[i]] = i;
  for (let i = 0; i < 256; i++) {
    const left = WHIRLPOOL_E[i >> 4];
    const right = inverse[i & 0xf];
    const mixed = WHIRLPOOL_R[left ^ right];
    sbox[i] = (WHIRLPOOL_E[left ^ mixed] << 4) | inverse[right ^ mixed];
  }
  const tables: number[][] = [];
  for (let t = 0; t < 8; t++) tables.push(Array.from({ length: 512 }, () => 0));
  const rotateRight64Hi = (hi: number, lo: number, bits: number): number => {
    if (bits === 32) return lo;
    if (bits > 32) return rotateRight64Hi(lo, hi, bits - 32);
    return ((hi >>> bits) | (lo << (32 - bits))) & 0xffffffff;
  };
  const rotateRight64Lo = (hi: number, lo: number, bits: number): number => {
    if (bits === 32) return hi;
    if (bits > 32) return rotateRight64Lo(lo, hi, bits - 32);
    return ((lo >>> bits) | (hi << (32 - bits))) & 0xffffffff;
  };
  for (let i = 0; i < 256; i++) {
    const v = Array.from({ length: 10 }, () => 0);
    v[1] = sbox[i];
    v[2] = v[1] << 1;
    if (v[2] >= 0x100) v[2] ^= 0x11d;
    v[3] = v[2] ^ v[1];
    v[4] = v[2] << 1;
    if (v[4] >= 0x100) v[4] ^= 0x11d;
    v[5] = v[4] ^ v[1];
    v[8] = v[4] << 1;
    if (v[8] >= 0x100) v[8] ^= 0x11d;
    v[9] = v[8] ^ v[1];
    tables[0][i * 2] =
      (v[WHIRLPOOL_THETA[0]] << 24) |
      (v[WHIRLPOOL_THETA[1]] << 16) |
      (v[WHIRLPOOL_THETA[2]] << 8) |
      v[WHIRLPOOL_THETA[3]];
    tables[0][i * 2 + 1] =
      (v[WHIRLPOOL_THETA[4]] << 24) |
      (v[WHIRLPOOL_THETA[5]] << 16) |
      (v[WHIRLPOOL_THETA[6]] << 8) |
      v[WHIRLPOOL_THETA[7]];
    for (let t = 1; t < 8; t++) {
      tables[t][i * 2] = rotateRight64Lo(tables[0][i * 2 + 1], tables[0][i * 2], t << 3);
      tables[t][i * 2 + 1] = rotateRight64Hi(tables[0][i * 2 + 1], tables[0][i * 2], t << 3);
    }
  }
  const roundConstants = Array.from({ length: 22 }, () => 0);
  for (let i = 1; i <= 10; i++) {
    roundConstants[i * 2] =
      (tables[0][16 * i - 16] & 0xff000000) ^
      (tables[1][16 * i - 14] & 0x00ff0000) ^
      (tables[2][16 * i - 12] & 0x0000ff00) ^
      (tables[3][16 * i - 10] & 0x000000ff);
    roundConstants[i * 2 + 1] =
      (tables[4][16 * i - 7] & 0xff000000) ^
      (tables[5][16 * i - 5] & 0x00ff0000) ^
      (tables[6][16 * i - 3] & 0x0000ff00) ^
      (tables[7][16 * i - 1] & 0x000000ff);
  }
  return { tables, roundConstants };
}

/** WHIRLPOOL digest (ISO/IEC 10118-3). */
export function whirlpool(input: Uint8Array): Uint8Array {
  if (!whirlpoolTables) whirlpoolTables = buildWhirlpoolTables();
  const { tables, roundConstants } = whirlpoolTables;
  const remainder = input.length % 64;
  const padLength = remainder < 32 ? 32 - remainder : 96 - remainder;
  const message = new Uint8Array(input.length + padLength + 32);
  message.set(input);
  message[input.length] = 0x80;
  const bitLength = input.length * 8;
  const low = bitLength >>> 0;
  const high = Math.floor(bitLength / 0x100000000) >>> 0;
  for (let i = 0; i < 4; i++) {
    message[message.length - 8 + i] = (high >>> ((3 - i) * 8)) & 0xff;
    message[message.length - 4 + i] = (low >>> ((3 - i) * 8)) & 0xff;
  }
  const hash = Array.from({ length: 16 }, () => 0);
  const key = Array.from({ length: 16 }, () => 0);
  const state = Array.from({ length: 16 }, () => 0);
  const work = Array.from({ length: 16 }, () => 0);
  for (let offset = 0; offset < message.length; offset += 64) {
    const block = Array.from({ length: 16 }, () => 0);
    for (let i = 0; i < 16; i++) {
      const index = offset + i * 4;
      block[i] =
        (message[index] << 24) |
        (message[index + 1] << 16) |
        (message[index + 2] << 8) |
        message[index + 3];
    }
    for (let i = 0; i < 16; i++) state[i] = block[i] ^ (key[i] = hash[i]);
    for (let round = 1; round <= 10; round++) {
      for (let i = 0; i < 8; i++) {
        work[i * 2] = 0;
        work[i * 2 + 1] = 0;
        for (let t = 0, shift = 56, half = 0; t < 8; t++, shift -= 8, half = shift < 32 ? 1 : 0) {
          const word = key[((i - t) & 7) * 2 + half];
          const byte = (word >>> (shift % 32)) & 0xff;
          work[i * 2] ^= tables[t][byte * 2];
          work[i * 2 + 1] ^= tables[t][byte * 2 + 1];
        }
      }
      for (let i = 0; i < 16; i++) key[i] = work[i];
      key[0] ^= roundConstants[round * 2];
      key[1] ^= roundConstants[round * 2 + 1];
      for (let i = 0; i < 8; i++) {
        work[i * 2] = key[i * 2];
        work[i * 2 + 1] = key[i * 2 + 1];
        for (let t = 0, shift = 56, half = 0; t < 8; t++, shift -= 8, half = shift < 32 ? 1 : 0) {
          const word = state[((i - t) & 7) * 2 + half];
          const byte = (word >>> (shift % 32)) & 0xff;
          work[i * 2] ^= tables[t][byte * 2];
          work[i * 2 + 1] ^= tables[t][byte * 2 + 1];
        }
      }
      for (let i = 0; i < 16; i++) state[i] = work[i];
    }
    for (let i = 0; i < 16; i++) hash[i] ^= state[i] ^ block[i];
  }
  const output = new Uint8Array(64);
  for (let i = 0; i < 16; i++) {
    output[i * 4] = (hash[i] >>> 24) & 0xff;
    output[i * 4 + 1] = (hash[i] >>> 16) & 0xff;
    output[i * 4 + 2] = (hash[i] >>> 8) & 0xff;
    output[i * 4 + 3] = hash[i] & 0xff;
  }
  return output;
}
