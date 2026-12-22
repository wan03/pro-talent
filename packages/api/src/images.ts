// Uploaded photos: check the bytes are the image type the request claims, and remove the data a camera hides in a
// file (EXIF with GPS, XMP, IPTC, text chunks) before anything is stored. The browser already re-draws photos, which
// drops all of it; this is for requests that don't come from our pages.

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

/** The image type the bytes really are, or null. */
export function sniffImage(b: Uint8Array): ImageMime | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && PNG_SIG.every((x, i) => b[i] === x)) return 'image/png';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'image/webp';
  return null;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// JPEG: drop APP1 (EXIF, XMP), APP12 and APP13 (IPTC) and comments; keep APP0 (JFIF), APP2 (colour profile), APP14.
const JPEG_DROP = new Set([0xe1, 0xec, 0xed, 0xfe]);
function stripJpeg(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xda) { parts.push(b.subarray(at)); return concat(parts); } // start of scan: the picture itself
    const len = (b[at + 2]! << 8) | b[at + 3]!;
    if (len < 2 || at + 2 + len > b.length) return null;
    if (!JPEG_DROP.has(marker)) parts.push(b.subarray(at, at + 2 + len));
    at += 2 + len;
  }
  return null;
}

// PNG: drop eXIf and the text and time chunks.
const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
function stripPng(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 8;
  while (at + 12 <= b.length) {
    const len = dv.getUint32(at);
    const type = ascii(b, at + 4, 4);
    const end = at + 12 + len;
    if (end > b.length) return null;
    if (!PNG_DROP.has(type)) parts.push(b.subarray(at, end));
    at = end;
    if (type === 'IEND') return concat(parts);
  }
  return null;
}

// WebP: drop the EXIF and XMP chunks and clear their flags in VP8X; fix the RIFF size.
function stripWebp(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const parts: Uint8Array[] = [];
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const riffEnd = Math.min(b.length, 8 + dv.getUint32(4, true));
  let at = 12;
  while (at + 8 <= riffEnd) {
    const type = ascii(b, at, 4);
    const len = dv.getUint32(at + 4, true);
    const end = at + 8 + len + (len & 1);
    if (at + 8 + len > riffEnd) return null;
    if (type === 'VP8X') {
      const chunk = b.slice(at, Math.min(end, riffEnd));
      chunk[8] = chunk[8]! & ~0x0c; // EXIF (0x08) and XMP (0x04) flags
      parts.push(chunk);
    } else if (type !== 'EXIF' && type !== 'XMP ') parts.push(b.subarray(at, Math.min(end, riffEnd)));
    at = end;
  }
  const body = concat(parts);
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12)); out.set(body, 12);
  new DataView(out.buffer).setUint32(4, 4 + body.length, true);
  return out;
}

export type CleanResult = { ok: true; mime: ImageMime; bytes: Uint8Array<ArrayBuffer> } | { ok: false; reason: 'not_an_image' | 'type_mismatch' | 'damaged' };

/** Check the bytes match `claimed` and return them without hidden metadata. */
export function cleanImage(bytes: Uint8Array, claimed: string): CleanResult {
  const real = sniffImage(bytes);
  if (!real) return { ok: false, reason: 'not_an_image' };
  if (real !== claimed) return { ok: false, reason: 'type_mismatch' };
  const out = real === 'image/jpeg' ? stripJpeg(bytes) : real === 'image/png' ? stripPng(bytes) : stripWebp(bytes);
  return out ? { ok: true, mime: real, bytes: out } : { ok: false, reason: 'damaged' };
}
