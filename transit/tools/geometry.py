"""Offline route geometry, tied to exact GTFS archive. No Google routing calls."""
import csv
import hashlib
import io
import itertools
import lzma
import math
import sqlite3
import sys
import zipfile
from pathlib import Path

SCHEMA = """
CREATE TABLE ride_shapes(trip TEXT PRIMARY KEY, shape TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE shape_geometry(shape TEXT PRIMARY KEY, points TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE walk_geometry(a TEXT,b TEXT,points TEXT NOT NULL,PRIMARY KEY(a,b)) WITHOUT ROWID;
CREATE TABLE rail_geometry(a TEXT,b TEXT,points TEXT NOT NULL,PRIMARY KEY(a,b)) WITHOUT ROWID;
"""
def encode(points):
    # Google's public polyline encoding format, not data from Google.
    previous = [0,0]
    out = []
    for p in points:
        for i in range(2):
            n = math.floor(p[i]*100000+0.5)
            delta,previous[i] = n-previous[i],n
            v = ~(delta<<1) if delta<0 else delta<<1
            while v>=32:
                out.append(chr(63+32+(v&31)));v>>=5
            out.append(chr(63+v))
    return ''.join(out)

def simplify(points):
    # Ramer-Douglas-Peucker within roughly 5 metres in Israel.
    if len(points)<3: return points
    keep={0,len(points)-1}
    jobs=[(0,len(points)-1)]
    while jobs:
        a,b=jobs.pop()
        x,y=points[a]; dx=(points[b][0]-x)*111195; dy=(points[b][1]-y)*94000
        den=dx*dx+dy*dy
        best,at=25,None
        for c in range(a+1,b):
            px=(points[c][0]-x)*111195; py=(points[c][1]-y)*94000
            t=max(0,min(1,(px*dx+py*dy)/den)) if den else 0
            distance=(px-t*dx)**2+(py-t*dy)**2
            if distance>best:best,at=distance,c
        if at is not None:
            keep.add(at);jobs.extend([(a,at),(at,b)])
    return [points[i] for i in sorted(keep)]

def build(feed,db,output):
    with sqlite3.connect(db) as d:
        active={r[0] for r in d.execute('select trip from runs')}
        expected=d.execute('select digest from meta').fetchone()[0]
    with feed.open('rb') as f: assert hashlib.file_digest(f,'sha256').hexdigest()==expected
    with zipfile.ZipFile(feed) as z,lzma.open(output,'wt',encoding='ascii') as o:
        o.write(expected+'\n')
        shapes=set()
        with io.TextIOWrapper(z.open('trips.txt'),encoding='utf-8-sig') as f:
            for r in csv.DictReader(f):
                if r['trip_id'] in active and r.get('shape_id'):
                    shapes.add(r['shape_id'])
                    o.write('T\t'+r['trip_id']+'\t'+r['shape_id']+'\n')
        with io.TextIOWrapper(z.open('shapes.txt'),encoding='utf-8-sig') as f:
            count=0;seen=set()
            for shape,group in itertools.groupby(csv.DictReader(f),key=lambda r:r['shape_id']):
                if shape not in shapes:continue
                assert shape not in seen
                seen.add(shape)
                pts=sorted((int(r['shape_pt_sequence']),float(r['shape_pt_lat']),float(r['shape_pt_lon'])) for r in group)
                if len(pts)<2:continue
                assert all(-90<lat<90 and -180<lon<180 for _,lat,lon in pts)
                line=encode(simplify([(lat,lon) for _,lat,lon in pts]))
                o.write('S\t'+shape+'\t'+line+'\n')
                count+=1
        print('Shapes',count,'used',len(shapes))

def enrich_geometry(db, fixture):
    db.executescript(SCHEMA)
    if not fixture.is_file():return
    with fixture.open('rb') as raw:
        if hashlib.file_digest(raw,'sha256').hexdigest() != 'ef36f85518bcfb9c102a4411723688e8a060e41a007506c1e69f70c1aaca9cf1':
            raise ValueError('Geometry fixture checksum mismatch')
    with lzma.open(fixture,'rt',encoding='ascii') as f:
        if f.readline().strip()!=db.execute('select digest from meta').fetchone()[0]:return
        for line in f:
            kind,key,data=line.rstrip('\n').split('\t')
            table={'T':'ride_shapes','S':'shape_geometry'}[kind]
            db.execute('INSERT INTO '+table+' VALUES(?,?)',(key,data))

def enrich_walk_geometry(db,fixture):
    if not fixture.is_file():return
    with fixture.open('rb') as raw:
        if hashlib.file_digest(raw,'sha256').hexdigest() != '55bc1e5de2cd264b841089c135766395b751aebc559f762191273f01d6da3613':
            raise ValueError('Walking geometry fixture checksum mismatch')
    with lzma.open(fixture,'rt',encoding='ascii') as f:
        if f.readline().strip()!=db.execute('select digest from meta').fetchone()[0]:return
        db.executemany('INSERT INTO walk_geometry VALUES(?,?,?)',(line.rstrip('\n').split('\t') for line in f))

def enrich_rail_geometry(db,fixture):
    if not fixture.is_file():return
    with fixture.open('rb') as raw:
        if hashlib.file_digest(raw,'sha256').hexdigest() != '2a56d8dc48dda261aa71250fe6bb0751dc729e946330e45320b7addcec4d44e5':
            raise ValueError('Rail geometry fixture checksum mismatch')
    with lzma.open(fixture,'rt',encoding='ascii') as f:
        if f.readline().strip()!=db.execute('select digest from meta').fetchone()[0]:return
        db.executemany('INSERT INTO rail_geometry VALUES(?,?,?)',(line.rstrip('\n').split('\t') for line in f))

if __name__=='__main__':build(*map(Path,sys.argv[1:]))
