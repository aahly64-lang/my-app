import { normalize, addressPoint, Reader, Stop } from './queries';
type Row = { street: string; area: string; number: string; lat: number; lon: number };
export type Suggestion = { point: Stop; streetOnly: boolean; missingHouse: boolean };
export function addressTerms(input: string) {
  const words = normalize(input.slice(0, 100))
    .split(' ')
    .filter((w) => w && !['רחוב', 'רח', 'ביישוב', 'יישוב', 'ישראל', 'מספר'].includes(w));
  const n = words.find((w) => /^\d{1,5}[א-תa-z]?$/.test(w));
  return { words: words.filter((w) => w !== n).slice(0, 9), number: n ?? '' };
}
// Match both "street number, city" and "city, street number" against indexed Hebrew names.
export async function suggestAddresses(db: Reader, input: string): Promise<Suggestion[]> {
  const { words, number } = addressTerms(input);
  if (!words.length || !words.some((w) => /[א-ת]/.test(w))) return [];
  const pairs = new Map<string, [string, string]>();
  function add(road: string, town: string) {
    if (road.length < 2) return;
    for (const key of [road, road.startsWith('ה') ? road.slice(1) : 'ה' + road]) {
      if (key.length > 1) pairs.set(key + '|' + town, [key, town]);
    }
  }
  add(words.join(' '), '');
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' '),
      b = words.slice(i).join(' ');
    add(a, b);
    add(b, a);
  }
  if (!pairs.size) return [];
  const data = [...pairs.values()];
  const rows = await db.getAllAsync<Row>(
    'SELECT street,area,number,lat,lon FROM addresses WHERE (' +
      data.map(([, town]) => (town ? '(road=? AND town=?)' : 'road=?')).join(' OR ') +
      ") AND number IN ('',?) ORDER BY (number<>'') DESC,area,street LIMIT 36",
    ...data.flatMap(([road, town]) => (town ? [road, town] : [road])),
    number,
  );
  const seen = new Set<string>(),
    result: Suggestion[] = [];
  for (const row of rows) {
    const key = row.street + ' ' + row.area;
    if (!row.number && seen.has(key)) continue;
    seen.add(key);
    const title = [row.street, row.number].filter(Boolean).join(' ') + ', ' + row.area;
    const p = addressPoint(title, row.lat, row.lon);
    if (result.some((v) => v.point.id === p.id)) continue;
    result.push({ point: p, streetOnly: !row.number, missingHouse: !!number && !row.number });
  }
  return result.slice(0, 6);
}
