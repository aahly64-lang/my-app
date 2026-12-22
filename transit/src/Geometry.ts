import * as q from './queries';

export type Point = { lat: number; lon: number };
export type Segment = { points: Point[]; kind: 'bus' | 'rail' | 'walk'; verified: boolean; inferredRail?: boolean };
export function decodePolyline(encoded: string): Point[] {
  let i = 0, lat = 0, lon = 0;
  const points: Point[] = [];
  function value() {
    let result = 0, shift = 0, b: number;
    do {
      if (i >= encoded.length || shift > 25) throw Error('Invalid polyline');
      b = encoded.charCodeAt(i++) - 63;
      if (b < 0 || b > 63) throw Error('Invalid coordinate');
      result |= (b & 31) << shift;
      shift += 5;
    } while (b >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  }
  while (i < encoded.length) {
    lat += value(); lon += value();
    if (Math.abs(lat) > 9000000 || Math.abs(lon) > 18000000 || points.length >= 30000)
      throw Error('Invalid shape');
    points.push({ lat: lat/100000, lon: lon/100000 });
  }
  return points;
}
// Snap stops to segments, in call order, on the trip's own published shape.
// A full route may loop or continue beyond the requested alighting stop.
export function clipShape(shape: Point[], stops: Point[], board=0, alight=stops.length-1): Point[] | undefined {
  if (shape.length < 2 || stops.length < 2 || board < 0 || alight <= board || alight >= stops.length) return;
  let floor = 0;
  const matched: { index: number; t: number; point: Point }[] = [];
  for (const stop of stops.slice(0,alight+1)) {
    let best: typeof matched[number] | undefined, distance = Infinity;
    const scale = Math.cos(stop.lat * Math.PI / 180);
    for (let i = Math.floor(floor); i < shape.length - 1; i++) {
      const a=shape[i], b=shape[i+1];
      const x=(b.lon-a.lon)*scale, y=b.lat-a.lat, den=x*x+y*y;
      const min=Math.max(0, floor-i);
      const t=Math.max(min,Math.min(1,den ? (((stop.lon-a.lon)*scale*x)+(stop.lat-a.lat)*y)/den : 0));
      const p={lat:a.lat+t*(b.lat-a.lat),lon:a.lon+t*(b.lon-a.lon)};
      const d=q.metersBetween(p,stop);
      if (d < distance) { distance=d; best={index:i,t,point:p}; }
      // Prefer the first close encounter, not a subsequent loop past the same stop.
      if (d <= 12) break;
    }
    if (!best || distance > 180) return;
    floor=best.index+best.t;
    matched.push(best);
  }
  const start=matched[board],end=matched[alight];
  if (end.index+end.t <= start.index+start.t) return;
  return [start.point,...shape.slice(start.index+1,end.index+1),end.point];
}
// Israel Railways currently publishes no GTFS shapes. Connect consecutive served
// stations using the OSM track graph; this is inferred infrastructure, not an official train path.
async function railFallback(db:q.Reader,stops:q.Call[],fallback:Segment):Promise<Segment> {
  if(stops.length<2)return fallback;
  try {
    const parts=await Promise.all(stops.slice(1).map(async (b,i)=>{
      const a=stops[i];
      const [row]=await db.getAllAsync<{points:string}>('SELECT points FROM rail_geometry WHERE a=? AND b=?',...[a.id,b.id].sort());
      if(!row)return [];
      const p=decodePolyline(row.points);
      if(a.id>b.id)p.reverse();
      return p;
    }));
    if(parts.some(p=>p.length<2))return fallback;
    return {points:parts.flat(),kind:'rail',verified:false,inferredRail:true};
  }catch{return fallback;}
}
export async function routeSegment(db: q.Reader, leg: q.PlannedTrip['legs'][number], stops: q.Call[], fullStops: q.Call[] = stops): Promise<Segment> {
  const kind = q.isTrain(leg.ride) ? 'rail' : 'bus';
  const fallback: Segment={points:stops, kind, verified:false};
  try {
    const [row]=await db.getAllAsync<{points:string}>('SELECT g.points FROM ride_shapes r JOIN shape_geometry g ON g.shape=r.shape WHERE r.trip=?',leg.ride.trip);
    if (!row) return leg.ride.mode===2 ? railFallback(db,stops,fallback) : fallback;
    const path=decodePolyline(row.points);
    // Align the *whole* ordered stop series (including predecessor stops on loops)
    // before clipping to the actual board and alight. If not supplied, use leg calls.
    if(stops.length<2)return fallback;
    const start=fullStops.findIndex(p=>p.seq===stops[0].seq), end=fullStops.findIndex(p=>p.seq===stops[stops.length-1].seq);
    const clipped=clipShape(path,fullStops,start,end);
    return clipped?{points:clipped,kind,verified:true}:fallback;
  } catch { return leg.ride.mode===2 ? railFallback(db,stops,fallback) : fallback; }
}
export async function walkSegments(db: q.Reader,a: q.Platform,b: q.Platform): Promise<Segment[]> {
  if(a.id===b.id)return [];
  const fallback: Segment={points:[a,b],kind:'walk',verified:false};
  try {
    const [row]=await db.getAllAsync<{points:string}>('SELECT points FROM walk_geometry WHERE a=? AND b=?',...[a.id,b.id].sort());
    if(!row)return [fallback];
    const path=decodePolyline(row.points);
    if(path.length<2)return [fallback];
    if(a.id>b.id)path.reverse();
    // Retain only the published pedestrian network; connections from pins or terminal
    // doors to that network are still estimates, not safe crossing instructions.
    if(q.metersBetween(a,path[0])>250||q.metersBetween(b,path[path.length-1])>250)return [fallback];
    return [
      {points:[a,path[0]],kind:'walk',verified:false},
      {points:path,kind:'walk',verified:true},
      {points:[path[path.length-1],b],kind:'walk',verified:false},
    ].filter(p=>q.metersBetween(p.points[0],p.points[p.points.length-1])>2 || p.verified) as Segment[];
  } catch{return [fallback];}
}
