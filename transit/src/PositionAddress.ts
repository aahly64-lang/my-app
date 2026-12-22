import { useEffect, useMemo, useState } from 'react';
import * as Location from 'expo-location';
import { bounded } from './Position';
import { metersBetween, normalize, Reader, Stop } from './queries';

// Only resolve an accepted one-shot location or a confirmed adjustment of that location.
// This excludes search results, saved stops, suggested stale fixes and live trip updates.
export function usesDeviceAddress(point?: Stop) {
  return !!point?.current && (!point.address || point.corrected === true);
}
type Fields = Partial<Location.LocationGeocodedAddress>;
const clean = (s?: string | null) =>
  typeof s === 'string'
    ? s
        .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
        .trim()
        .replace(/\s+/g, ' ')
    : '';
export function phoneLabel(value: Fields, point: Stop) {
  const area = clean(value.city) || clean(value.district);
  const number = clean(value.streetNumber);
  let street = clean(value.street);
  if (!street || street === area || /^[\d .,+-]+$/.test(street)) return { area, street: '' };
  // A house number is only an estimate. Never infer one from a nearby pin.
  const precise = point.corrected || (point.accuracy != null && point.accuracy <= 30);
  if (/^\d{1,5}[א-תa-zA-Z]?(?:[-/]\d{1,5})?$/.test(number)) {
    if (street.endsWith(' ' + number)) street = street.slice(0, -number.length).trim();
    if (precise) street += ' ' + number;
  }
  if (!precise) street = street.replace(/\s+\d{1,5}[א-תa-zA-Z]?(?:[-/]\d{1,5})?$/, '').trim();
  const title = [street, area].filter(Boolean).join(', ');
  return { area, street: precise ? title : 'באזור ' + title };
}

type Anchor = { street: string; area: string; lat: number; lon: number };
async function localStreet(db: Reader, point: Stop, area: string) {
  // The directory has street anchors and building pins, not building footprints.
  // A nearby street is a landmark only. Ignore ambiguous junctions.
  const lat = Math.round(point.lat * 1e5),
    lon = Math.round(point.lon * 1e5);
  const rows = await db.getAllAsync<Anchor>(
    'SELECT s.street,s.area,p.lat/100000.0 AS lat,p.lon/100000.0 AS lon FROM pins p JOIN streets s USING(id) WHERE p.lat BETWEEN ? AND ? AND p.lon BETWEEN ? AND ?',
    lat - 45,
    lat + 45,
    lon - 55,
    lon + 55,
  );
  const candidates = rows
    .map((r) => ({ ...r, distance: metersBetween(point, r) }))
    .filter((r) => r.distance <= 45 && (!area || normalize(area) === normalize(r.area)))
    .sort((a, b) => a.distance - b.distance);
  const first = candidates[0];
  if (
    !first ||
    candidates.some(
      (r) => r.distance - first.distance < 10 && (r.street !== first.street || r.area !== first.area),
    )
  )
    return '';
  return 'ליד רחוב ' + first.street + ', ' + first.area;
}

export async function resolvePointName(point: Stop, directory?: Reader): Promise<string> {
  if (!usesDeviceAddress(point)) return point.name;
  let area = '';
  try {
    const results = await bounded(
      Location.reverseGeocodeAsync({ latitude: point.lat, longitude: point.lon }),
      4000,
    );
    for (const value of results) {
      const label = phoneLabel(value, point);
      if (label.street) return label.street;
      if (!area) area = label.area;
    }
  } catch {}
  if (directory && (point.corrected || (point.accuracy ?? Infinity) <= 60)) {
    try {
      const nearby = await bounded(localStreet(directory, point, area), 1200);
      if (nearby) return nearby;
    } catch {}
  }
  if (area) return 'באזור ' + area;
  return point.landmark || (point.corrected ? 'נקודה שסומנה במפה' : 'המיקום שלי · כתובת לא זמינה');
}

// The key is the selected object, never the device ID or a rounded coordinate.
// Switching direction reuses the same lookup. Replacing the point discards late results.
const lookups = new WeakMap<Stop, Promise<string>>();
export function useNamedPoint(point: Stop | undefined, directory?: Reader) {
  const [result, setResult] = useState<{ point: Stop; name: string }>();
  useEffect(() => {
    if (!point || !usesDeviceAddress(point)) {
      setResult(undefined);
      return;
    }
    let active = true;
    let pending = lookups.get(point);
    if (!pending) {
      pending = resolvePointName(point, directory);
      lookups.set(point, pending);
    }
    pending.then((name) => {
      if (active) setResult({ point, name });
    });
    return () => {
      active = false;
    };
  }, [point, directory]);
  // Keep the original planning object stable while the display label changes.
  return useMemo(
    () =>
      point && usesDeviceAddress(point)
        ? { ...point, name: result?.point === point ? result.name : 'מזהה כתובת…' }
        : point,
    [point, result],
  );
}
