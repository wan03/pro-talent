import type { Access, Point } from './types.ts';

export const DEFAULT_RADIUS_MI = 40;
/** Tampa downtown: where the demo "is" when nothing else says where the viewer is. */
export const TAMPA: Point = { lat: 27.9506, lng: -82.4572 };

export function distanceMi(a: Point, b: Point): number {
  const R = 3958.8;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export interface AccessInput {
  viewer: Point;
  viewerHasPassport: boolean;
  profilePoint: Point;
  /** Centers of the extra cities the profile shows up in. Only count when the profile has Passport. */
  profileTravelPoints: Point[];
  profileHasPassport: boolean;
  radiusMi: number;
}

/**
 * The local rule:
 * - local if the profile is within the radius of the viewer;
 * - or the profile has Passport and lists a city whose center is within the radius of the viewer;
 * - or the viewer has Passport (they can use anywhere fully);
 * - otherwise preview.
 */
export function accessFor(i: AccessInput): { access: Access; distanceMi: number } {
  const d = distanceMi(i.viewer, i.profilePoint);
  if (d <= i.radiusMi) return { access: 'local', distanceMi: d };
  if (i.profileHasPassport) {
    for (const p of i.profileTravelPoints) {
      if (distanceMi(i.viewer, p) <= i.radiusMi) return { access: 'local', distanceMi: d };
    }
  }
  if (i.viewerHasPassport) return { access: 'local', distanceMi: d };
  return { access: 'preview', distanceMi: d };
}

export function parsePoint(s: string | null | undefined): Point | null {
  if (!s) return null;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}
