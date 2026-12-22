import { describe, expect, it } from 'vitest';
import { cleanImage, sniffImage } from '../src/images.ts';

// Tiny pictures made with Pillow carrying a camera name, made-up GPS, a comment and XMP.
const FIXTURES = {
  'image/jpeg': '/9j/4AAQSkZJRgABAQAAAQABAAD/4QCcRXhpZgAATU0AKgAAAAgAAgEPAAIAAAAIAAAAJoglAAQAAAABAAAALgAAAABUZXN0Q2FtAAAEAAEAAgAAAAJOAAAAAAIABQAAAAMAAABkAAMAAgAAAAJXAAAAAAQABQAAAAMAAAB8AAAAAAAAABsAAAABAAAAOQAAAAEAAAAAAAAAAQAAAFIAAAABAAAAGwAAAAEAAAAAAAAAAf/+AA1zZWNyZXQgbm90Zf/bAEMACAYGBwYFCAcHBwkJCAoMFA0MCwsMGRITDxQdGh8eHRocHCAkLicgIiwjHBwoNyksMDE0NDQfJzk9ODI8LjM0Mv/bAEMBCQkJDAsMGA0NGDIhHCEyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMv/AABEIABAAEAMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/AM6iiivmz7g//9k=',
  'image/png': 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAE3RFWHRDb21tZW50AHNlY3JldCBub3RlsSbYRQAAABV0RVh0TG9jYXRpb24AMjcuOTUsLTgyLjQ1jiWjXwAAAJRlWElmTU0AKgAAAAgAAgEPAAIAAAAIAAAAJoglAAQAAAABAAAALgAAAABUZXN0Q2FtAAAEAAEAAgAAAAJOAAAAAAIABQAAAAMAAABkAAMAAgAAAAJXAAAAAAQABQAAAAMAAAB8AAAAAAAAABsAAAABAAAAOQAAAAEAAAAAAAAAAQAAAFIAAAABAAAAGwAAAAEAAAAAAAAAAdXACC4AAAAZSURBVHicYzwRoMFACmAiSfWohlENQ0oDAAZsAWB706s3AAAAAElFTkSuQmCC',
  'image/webp': 'UklGRg4BAABXRUJQVlA4WAoAAAAMAAAADwAADwAAVlA4IC4AAADQAQCdASoQABAAAUAmJaACdLoB+AADsAD+6Di/+YJX5Bu1D/7B384D84D+igAARVhJRpQAAABNTQAqAAAACAACAQ8AAgAAAAgAAAAmiCUABAAAAAEAAAAuAAAAAFRlc3RDYW0AAAQAAQACAAAAAk4AAAAAAgAFAAAAAwAAAGQAAwACAAAAAlcAAAAABAAFAAAAAwAAAHwAAAAAAAAAGwAAAAEAAAA5AAAAAQAAAAAAAAABAAAAUgAAAAEAAAAbAAAAAQAAAAAAAAABWE1QIB0AAAA8eDp4bXBtZXRhPnNlY3JldDwveDp4bXBtZXRhPgA=',
} as const;
const bytesOf = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('uploaded photos', () => {
  for (const [mime, b64] of Object.entries(FIXTURES)) {
    it(`${mime}: hidden data removed, picture kept`, () => {
      const before = bytesOf(b64);
      expect(text(before)).toMatch(/TestCam/);
      const r = cleanImage(before, mime);
      if (!r.ok) throw new Error(r.reason);
      expect(r.mime).toBe(mime);
      expect(sniffImage(r.bytes)).toBe(mime);
      expect(r.bytes.length).toBeLessThan(before.length);
      for (const secret of ['TestCam', 'secret', 'Exif', 'xmpmeta', 'eXIf', 'tEXt']) expect(text(r.bytes)).not.toContain(secret);
    });
  }

  it('refuses what is not the image it claims', () => {
    expect(cleanImage(bytesOf(FIXTURES['image/jpeg']), 'image/png')).toEqual({ ok: false, reason: 'type_mismatch' });
    expect(cleanImage(new TextEncoder().encode('<html><script>alert(1)</script>'), 'image/jpeg')).toEqual({ ok: false, reason: 'not_an_image' });
    expect(cleanImage(bytesOf(FIXTURES['image/jpeg']).subarray(0, 40), 'image/jpeg')).toEqual({ ok: false, reason: 'damaged' });
    expect(cleanImage(bytesOf(FIXTURES['image/png']).subarray(0, 60), 'image/png')).toEqual({ ok: false, reason: 'damaged' });
  });
});
