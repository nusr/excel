import { md5, ripemd160 } from '@noble/hashes/legacy.js';

/**
 * Digests for algorithms that WebCrypto's `crypto.subtle.digest` does not provide.
 * @noble/hashes is audited, zero-dependency and browser-safe, so it is used instead of
 * hand-rolled implementations.
 */
export { md5, ripemd160 };

export type LocalDigest = (input: Uint8Array) => Uint8Array;

const LOCAL_DIGESTS: Record<string, LocalDigest> = {
  MD5: md5,
  'RIPEMD-160': ripemd160,
};

/** Returns a digest for browsers lacking it in WebCrypto, or undefined. */
export function getLocalDigest(name: string): LocalDigest | undefined {
  return LOCAL_DIGESTS[name];
}
