const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8');

export function stringToUtf8Bytes(text: string): Uint8Array {
  return utf8Encoder.encode(text);
}

export function utf8BytesToString(bytes: Uint8Array): string {
  return utf8Decoder.decode(bytes);
}

/**
 * Pure RFC-3174 SHA-1 implementation operating on Uint8Array.
 * Zero Node.js or WebCrypto async dependency — deterministic & synchronous across Desktop, Mobile, and Tests.
 */
export function sha1Bytes(message: Uint8Array): string {
  const ml = message.length;
  const bitLengthHi = Math.floor((ml * 8) / 0x100000000);
  const bitLengthLo = (ml * 8) >>> 0;

  const paddedLength = ((ml + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(message, 0);
  padded[ml] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, bitLengthHi, false);
  view.setUint32(paddedLength - 4, bitLengthLo, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Int32Array(80);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getInt32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      const n = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = (n << 1) | (n >>> 31);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) | 0;
      e = d;
      d = c;
      c = (b << 30) | (b >>> 2);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }

  const toHex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return toHex(h0) + toHex(h1) + toHex(h2) + toHex(h3) + toHex(h4);
}

/**
 * Compute standard Git Blob SHA-1: sha1("blob " + byteLength + "\0" + content)
 * Matches GitHub's Git Tree `sha` values byte-for-byte.
 */
export function computeGitBlobSha1(input: string | Uint8Array | ArrayBuffer): string {
  const contentBytes =
    typeof input === 'string'
      ? stringToUtf8Bytes(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input);

  const headerBytes = stringToUtf8Bytes(`blob ${contentBytes.byteLength}\0`);
  const combined = new Uint8Array(headerBytes.byteLength + contentBytes.byteLength);
  combined.set(headerBytes, 0);
  combined.set(contentBytes, headerBytes.byteLength);

  return sha1Bytes(combined);
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ToBase64(bytes: Uint8Array): string {
  let result = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;

    result += B64_CHARS[b0 >> 2];
    result += B64_CHARS[((b0 & 3) << 4) | (b1 >> 4)];
    result += i + 1 < len ? B64_CHARS[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    result += i + 2 < len ? B64_CHARS[b2 & 63] : '=';
  }
  return result;
}

export function base64ToUint8(base64: string): Uint8Array {
  const clean = base64.replace(/[\r\n\s]/g, '');
  if (!clean) return new Uint8Array(0);

  const lookup = new Int16Array(256).fill(-1);
  for (let i = 0; i < B64_CHARS.length; i++) {
    lookup[B64_CHARS.charCodeAt(i)] = i;
  }

  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLength = Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  const out = new Uint8Array(byteLength);

  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = lookup[clean.charCodeAt(i)] ?? 0;
    const c1 = lookup[clean.charCodeAt(i + 1)] ?? 0;
    const c2 = i + 2 < clean.length && clean[i + 2] !== '=' ? lookup[clean.charCodeAt(i + 2)] : 0;
    const c3 = i + 3 < clean.length && clean[i + 3] !== '=' ? lookup[clean.charCodeAt(i + 3)] : 0;

    if (outIdx < byteLength) out[outIdx++] = (c0 << 2) | (c1 >> 4);
    if (outIdx < byteLength) out[outIdx++] = ((c1 & 15) << 4) | (c2 >> 2);
    if (outIdx < byteLength) out[outIdx++] = ((c2 & 3) << 6) | c3;
  }

  return out;
}

export function utf8ToBase64(text: string): string {
  return uint8ToBase64(stringToUtf8Bytes(text));
}

export function base64ToUtf8(base64: string): string {
  return utf8BytesToString(base64ToUint8(base64));
}
