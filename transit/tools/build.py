"""Build an offline, indexed schedule from Israel MOT GTFS. Python 3.11+."""
import argparse
import csv
import hashlib
import io
import itertools
import json
import math
import os
import re
import sqlite3
import tempfile
import urllib.request
import zipfile
from collections import Counter
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path

SOURCE = 'https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip'
WEEK = 'monday tuesday wednesday thursday friday saturday sunday'.split()
SCHEMA = """
PRAGMA user_version=1;
PRAGMA journal_mode=OFF;
PRAGMA synchronous=OFF;
PRAGMA temp_store=MEMORY;
CREATE TABLE meta(firstDay TEXT, lastDay TEXT, digest TEXT, maxSeconds INTEGER);
CREATE TABLE stops(id TEXT PRIMARY KEY, code TEXT, name TEXT, city TEXT,
                   lat REAL, lon REAL, search TEXT) WITHOUT ROWID;
CREATE TABLE routes(id TEXT PRIMARY KEY, line TEXT, name TEXT, agency TEXT,
                    mode INTEGER, search TEXT) WITHOUT ROWID;
CREATE TABLE patterns(id INTEGER PRIMARY KEY, route TEXT, head TEXT);
CREATE TABLE visits(pattern INTEGER, seq INTEGER, stop TEXT, arr INTEGER,
                    dep INTEGER, board INTEGER, alight INTEGER,
                    PRIMARY KEY(pattern,seq)) WITHOUT ROWID;
CREATE TABLE runs(pattern INTEGER, start INTEGER, days INTEGER, trip TEXT,
                  PRIMARY KEY(pattern,start,trip)) WITHOUT ROWID;
"""
INDEXES = """
CREATE INDEX by_stop ON visits(stop,pattern,seq);
CREATE INDEX by_line ON routes(line);
CREATE INDEX by_route ON patterns(route);
CREATE INDEX by_latitude ON stops(lat,lon);
CREATE INDEX by_code ON stops(code);
ANALYZE;
"""

def normal(s):
    # Keep in sync with normalize() in src/queries.ts.
    return ' '.join(re.sub(r"[^a-z0-9א-ת]+", " ", re.sub(
        r"""['"׳״‘’“”\u0591-\u05bd\u05bf\u05c1\u05c2]""", "", s.lower())).split())

def table(z, name, fields):
    with z.open(name+'.txt') as raw, io.TextIOWrapper(raw, encoding='utf-8-sig', newline='') as f:
        rows = csv.DictReader(f)
        if not set(fields.split()).issubset(rows.fieldnames or []):
            raise ValueError(f'{name}: missing required columns')
        for row in rows:
            if None in row or None in row.values():
                raise ValueError(f'{name}: malformed row {rows.line_num}')
            yield row

def calendars(z):
    weekly, exceptions, bounds = {}, [], []
    if 'calendar.txt' in z.namelist():
        for r in table(z, 'calendar', 'service_id start_date end_date '+' '.join(WEEK)):
            a, b = date.fromisoformat(r['start_date']), date.fromisoformat(r['end_date'])
            if a > b or any(r[k] not in ('0','1') for k in WEEK) or r['service_id'] in weekly:
                raise ValueError('invalid weekly service')
            weekly[r['service_id']] = (a, b, [r[k]=='1' for k in WEEK])
            bounds.extend([a,b])
    if 'calendar_dates.txt' in z.namelist():
        for r in table(z, 'calendar_dates', 'service_id date exception_type'):
            day = date.fromisoformat(r['date'])
            if r['exception_type'] not in ('1','2'):
                raise ValueError('invalid exception type')
            bounds.append(day)
            exceptions.append((r['service_id'], day, r['exception_type']=='1'))
    if not bounds or (max(bounds)-min(bounds)).days >= 62:
        raise ValueError('Expected an Israeli feed with 1 to 62 service dates')
    first, last = min(bounds), max(bounds)
    dates = [first+timedelta(days=i) for i in range((last-first).days+1)]
    masks = {sid: sum(1 << i for i,d in enumerate(dates) if a<=d<=b and days[d.weekday()])
             for sid,(a,b,days) in weekly.items()}
    for sid, day, add in exceptions:
        flag = 1 << (day-first).days
        cur = masks.get(sid,0)
        masks[sid] = cur | flag if add else cur & ~flag
    return first.isoformat(), last.isoformat(), masks

@lru_cache(maxsize=120000)
def seconds(s):
    h,m,t = map(int,s.split(':'))
    if not (0<=h<48 and 0<=m<60 and 0<=t<60):
        raise ValueError(f'bad GTFS time {s}')
    return h*3600 + m*60 + t

def timed_rows(z):
    # This feed groups rows by trip but can add or reorder columns.
    with z.open('stop_times.txt') as raw, io.TextIOWrapper(raw, encoding='utf-8-sig', newline='') as f:
        reader = csv.reader(f)
        header = next(reader)
        trip, seq, stop, arr, dep = (header.index(k) for k in
            'trip_id stop_sequence stop_id arrival_time departure_time'.split())
        pickup, drop = (header.index(k) if k in header else None for k in ['pickup_type','drop_off_type'])
        for r in reader:
            if r:
                yield (r[trip],int(r[seq]),r[stop],seconds(r[arr]),seconds(r[dep]),
                       int(r[pickup] or 0) if pickup is not None else 0,
                       int(r[drop] or 0) if drop is not None else 0)

def compile_feed(z, db, digest):
    if 'frequencies.txt' in z.namelist():
        raise ValueError('frequency-based trips require a different importer')
    db.executescript(SCHEMA)
    first,last,masks = calendars(z)
    agencies = {}
    for r in table(z,'agency','agency_id agency_name agency_timezone'):
        if r['agency_timezone'] != 'Asia/Jerusalem':
            raise ValueError('unexpected feed time zone')
        agencies[r['agency_id']] = r['agency_name']
    stops, routes = set(), set()
    for r in table(z,'stops','stop_id stop_name stop_lat stop_lon'):
        # MOT also references location_type=1 directly from stop_times.
        # Queries only expose stops with scheduled visits.
        sid, name, code = r['stop_id'],r['stop_name'],r.get('stop_code','')
        m = re.search(r'עיר:\s*(.*?)(?:\s*רציף:|\s*קומה:|$)',r.get('stop_desc',''))
        city = m.group(1).strip() if m else ''
        lat,lon = float(r['stop_lat']),float(r['stop_lon'])
        if not (math.isfinite(lat) and math.isfinite(lon) and -90<lat<90 and -180<lon<180):
            raise ValueError('invalid coordinates')
        db.execute('INSERT INTO stops VALUES(?,?,?,?,?,?,?)',
                   (sid,code,name,city,lat,lon,normal(f'{name} {city} {code}')))
        stops.add(sid)
    for r in table(z,'routes','route_id agency_id route_short_name route_long_name route_type'):
        rid, line, name = r['route_id'],r['route_short_name'],r['route_long_name']
        agency = agencies[r['agency_id']]
        db.execute('INSERT INTO routes VALUES(?,?,?,?,?,?)',
                   (rid,line,name,agency,int(r['route_type']),normal(f'{line} {name} {agency}')))
        routes.add(rid)
    trips = {}
    for r in table(z,'trips','route_id service_id trip_id'):
        tid, rid = r['trip_id'], r['route_id']
        if tid in trips or rid not in routes:
            raise ValueError(f'invalid trip {tid}')
        trips[tid] = rid, r.get('trip_headsign','').replace('_',' · '), masks[r['service_id']]
    patterns, skipped, counts = {}, Counter(), Counter()
    longest = 0
    for tid, rows in itertools.groupby(timed_rows(z), key=lambda row:row[0]):
        if tid not in trips:
            raise ValueError(f'unknown or non-contiguous trip {tid}')
        rid, head, days = trips.pop(tid)
        events = sorted(rows, key=lambda r:r[1])
        if not days:
            skipped['inactive'] += 1
            continue
        if any(r[2] not in stops for r in events):
            skipped['missingStop'] += 1
            continue
        if (len(events)<2 or any(r[3]>r[4] for r in events) or
            any(a[1]>=b[1] or a[4]>b[3] for a,b in zip(events,events[1:]))):
            skipped['sequenceOrTime'] += 1
            continue
        start = events[0][3]
        # Preserve pickup restrictions. Only ordinary boarding/alighting (0)
        # is offered in the UI. Never silently suggest a request-only service.
        offsets = tuple((seq,sid,arr-start,dep-start,pu,do)
                        for _,seq,sid,arr,dep,pu,do in events)
        key = rid,head,offsets
        pid = patterns.get(key)
        if pid is None:
            pid = len(patterns)+1
            patterns[key] = pid
            db.execute('INSERT INTO patterns VALUES(?,?,?)',(pid,rid,head))
            db.executemany('INSERT INTO visits VALUES(?,?,?,?,?,?,?)',((pid,*v) for v in offsets))
        db.execute('INSERT INTO runs VALUES(?,?,?,?)',(pid,start,days,tid))
        counts['trips'] += 1
        counts['events'] += len(events)
        longest = max(longest,events[-1][4])
    skipped['noStopTimes'] += len(trips)
    # A weekly service may have no dates in a short partial week.
    rejected = sum(skipped.values()) - skipped['inactive']
    if not counts['trips'] or rejected > counts['trips']*.02:
        raise ValueError(f'incomplete feed: {counts}, {skipped}')
    db.execute('INSERT INTO meta VALUES(?,?,?,?)',(first,last,digest,longest))
    db.executescript(INDEXES)
    if db.execute('PRAGMA quick_check').fetchone() != ('ok',):
        raise ValueError('index validation failed')
    return dict(first=first,last=last,sha256=digest,stops=len(stops),routes=len(routes),
                patterns=len(patterns),**counts,skipped=dict(skipped))

def build(source, output):
    output.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        tmp = Path(tmp)
        if source is None:
            source = tmp/'feed.zip'
            with urllib.request.urlopen(SOURCE,timeout=90) as res, source.open('wb') as out:
                if res.geturl() != SOURCE:
                    raise ValueError('unexpected feed redirect')
                while chunk := res.read(1024**2):
                    if out.tell()+len(chunk)>400*1024**2:
                        raise ValueError('oversized GTFS archive')
                    out.write(chunk)
        with source.open('rb') as f:
            digest = hashlib.file_digest(f,'sha256').hexdigest()
        with zipfile.ZipFile(source) as z:
            if sum(item.file_size for item in z.infolist()) > 2*1024**3:
                raise ValueError('oversized GTFS data')
            db = sqlite3.connect(tmp/'next.db')
            try:
                report = compile_feed(z,db,digest)
            finally:
                db.close()
        report['bytes'] = (tmp/'next.db').stat().st_size
        os.replace(tmp/'next.db',output)
        return report

if __name__=='__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--zip', type=Path, help='use an existing archive instead of downloading')
    p.add_argument('--out', type=Path, default=Path(__file__).resolve().parents[1]/'.cache/israel.db')
    args = p.parse_args()
    print(json.dumps(build(args.zip,args.out),indent=2))
