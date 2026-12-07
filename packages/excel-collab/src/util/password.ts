/**
 * Excel's legacy 16-bit sheet-protection hash, written as four upper-case hex digits in
 * `sheetProtection@password`. It is an obfuscation, not a security measure, but it is what
 * Excel and excelize interoperate on.
 */
export function legacyPasswordHash(password: string): string {
  let hash = 0;
  for (let i = password.length - 1; i >= 0; i--) {
    hash = ((hash >> 14) & 1) | ((hash << 1) & 0x7fff);
    hash ^= password.charCodeAt(i);
  }
  hash = ((hash >> 14) & 1) | ((hash << 1) & 0x7fff);
  hash ^= password.length;
  hash ^= 0xce4b;
  return hash.toString(16).toUpperCase().padStart(4, '0');
}

/** Algorithms of the modern `sheetProtection` hash that WebCrypto can verify. */
const MODERN_ALGORITHMS = ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'] as const;
type ModernAlgorithm = (typeof MODERN_ALGORITHMS)[number];

export type ModernProtectionHash = {
  algorithmName: ModernAlgorithm;
  spinCount: number;
  saltValue: string;
  hashValue: string;
};

const MODERN_SEPARATOR = '$';

/**
 * A modern hash is kept in `WorksheetType.protectionHash` as `ALG$spin$salt$hash` (base64
 * never contains `$`); a legacy hash is the plain four hex digits.
 */
export function encodeModernProtectionHash(hash: ModernProtectionHash): string {
  return [hash.algorithmName, hash.spinCount, hash.saltValue, hash.hashValue].join(
    MODERN_SEPARATOR,
  );
}

export function decodeModernProtectionHash(value: string): ModernProtectionHash | undefined {
  const parts = value.split(MODERN_SEPARATOR);
  if (parts.length !== 4) return undefined;
  const [algorithmName, spin, saltValue, hashValue] = parts;
  const spinCount = Number(spin);
  if (!isModernAlgorithm(algorithmName) || !Number.isInteger(spinCount) || spinCount < 0) {
    return undefined;
  }
  return { algorithmName, spinCount, saltValue, hashValue };
}

export function isModernAlgorithm(name: string): name is ModernAlgorithm {
  return (MODERN_ALGORITHMS as readonly string[]).includes(name);
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * ECMA-376 password hash: H0 = H(salt + UTF-16LE(password)), Hn = H(Hn-1 + LE32(n-1)).
 * Matches the values Excel and excelize write for SHA-1 / SHA-256 / SHA-384 / SHA-512.
 */
export async function modernPasswordHash(
  password: string,
  algorithmName: ModernAlgorithm,
  saltValue: string,
  spinCount: number,
): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto is not available');
  const salt = base64ToBytes(saltValue);
  const input = new Uint8Array(salt.length + password.length * 2);
  input.set(salt);
  for (let i = 0; i < password.length; i++) {
    const code = password.charCodeAt(i);
    input[salt.length + i * 2] = code & 0xff;
    input[salt.length + i * 2 + 1] = code >> 8;
  }
  let hash = new Uint8Array(await subtle.digest(algorithmName, input));
  const buffer = new Uint8Array(hash.length + 4);
  const view = new DataView(buffer.buffer);
  for (let i = 0; i < spinCount; i++) {
    buffer.set(hash);
    view.setUint32(hash.length, i, true);
    hash = new Uint8Array(await subtle.digest(algorithmName, buffer));
  }
  return bytesToBase64(hash);
}

/** Checks a password against a stored legacy or modern protection hash. */
export async function verifyProtectionPassword(stored: string, password: string): Promise<boolean> {
  const modern = decodeModernProtectionHash(stored);
  if (!modern) return legacyPasswordHash(password) === stored;
  const actual = await modernPasswordHash(
    password,
    modern.algorithmName,
    modern.saltValue,
    modern.spinCount,
  );
  return actual === modern.hashValue;
}
