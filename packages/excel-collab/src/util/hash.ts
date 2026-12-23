import { md5, ripemd160 } from '@noble/hashes/legacy.js';
import { md2, md4, whirlpool } from './legacyHashes';

/**
 * Digests for algorithms that WebCrypto's `crypto.subtle.digest` does not provide.
 * @noble/hashes is audited, zero-dependency and browser-safe, so it is used instead of
 * hand-rolled implementations. MD2, MD4 and WHIRLPOOL are absent from both WebCrypto and
 * @noble/hashes and are implemented in `legacyHashes.ts` from their specifications.
 */
export { md2, md4, whirlpool, md5, ripemd160 };

export type LocalDigest = (input: Uint8Array) => Uint8Array;

const LOCAL_DIGESTS: Record<string, LocalDigest> = {
  MD2: md2,
  MD4: md4,
  MD5: md5,
  'RIPEMD-160': ripemd160,
  WHIRLPOOL: whirlpool,
};

/** Returns a digest for browsers lacking it in WebCrypto, or undefined. */
export function getLocalDigest(name: string): LocalDigest | undefined {
  return LOCAL_DIGESTS[name];
}
