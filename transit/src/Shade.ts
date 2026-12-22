// Which side of a bus is in the shade. The position of the sun is computed on the phone, from the
// time and the road. Clouds, buildings and hills are not known here.
import * as q from './queries';
import { routeSegment, type Point } from './Geometry';

const rad = Math.PI / 180;
/** Height above the horizon and direction (clockwise from north) in degrees. Good to about 0.1°. */
export function sun(t: number, lat: number, lon: number) {
  const n = t / 86400 - 10957.5; // Days since noon of 1.1.2000, UTC.
  const g = (357.528 + 0.9856003 * n) * rad;
  const l = (280.46 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const tilt = 23.439 * rad;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(l), Math.cos(l));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(l));
  const hour = ((280.46062 + 360.98564737 * n + lon) % 360) * rad - ascension;
  const phi = lat * rad;
  const height = Math.asin(
    Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hour),
  );
  const south = Math.atan2(
    Math.sin(hour),
    Math.cos(hour) * Math.sin(phi) - Math.tan(declination) * Math.cos(phi),
  );
  return { height: height / rad, azimuth: (south / rad + 540) % 360 };
}

export type Side = 'left' | 'right';
const lowSun = 3,
  shortRide = 8 * 60,
  clearly = 0.7,
  worthSaying = 0.3;
/** The sunny side when it is clearly one of them for a good part of the ride. */
export function sunnySide(points: Point[], depart: number, arrive: number): Side | undefined {
  if (arrive - depart < shortRide || points.length < 2) return;
  const lengths = points.slice(1).map((p, i) => q.metersBetween(points[i], p));
  const total = lengths.reduce((a, b) => a + b, 0);
  if (!total) return;
  let done = 0,
    left = 0,
    right = 0;
  lengths.forEach((length, i) => {
    if (!length) return;
    const a = points[i],
      b = points[i + 1];
    const at = depart + ((done + length / 2) / total) * (arrive - depart);
    done += length;
    const { height, azimuth } = sun(at, a.lat, a.lon);
    if (height < lowSun) return;
    const heading = Math.atan2((b.lon - a.lon) * Math.cos(a.lat * rad), b.lat - a.lat);
    // How squarely the light meets the side windows. Overhead or straight ahead it does not.
    const side = Math.sin(azimuth * rad - heading) * Math.cos(height * rad);
    if (side > 0) right += side * length;
    else left -= side * length;
  });
  const most = Math.max(left, right);
  if (most < clearly * (left + right) || most < worthSaying * total) return;
  return right > left ? 'right' : 'left';
}
/** Buses only: in a train the seats face both ways and passengers cannot tell its direction. */
export async function legSun(db: q.Reader, leg: q.RailLeg): Promise<Side | undefined> {
  if (leg.ride.mode !== 3 || leg.arrive - leg.ride.depart < shortRide) return;
  const calls = await q.calls(db, leg.ride.pattern);
  const stops = q.mappedLeg(calls, leg);
  if (stops.length < 2) return;
  const { points } = await routeSegment(db, leg, stops, calls);
  return sunnySide(points, leg.ride.depart, leg.arrive);
}
export const shadeText = (sunny: Side) =>
  sunny === 'left'
    ? 'הצד המוצל: ימין. השמש משמאל ברוב הדרך'
    : 'הצד המוצל: שמאל. השמש מימין ברוב הדרך';
