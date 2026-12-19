"""Offline, Hebrew address suggestions and street anchors. OSM data, ODbL 1.0.
If a city is missing, use the nearest public stop as a locality hint only.
"""
import hashlib
import lzma
import re
import sqlite3
import sys
from collections import defaultdict
from pathlib import Path
from build import normal

FIXTURE = Path(__file__).resolve().parents[1]/'tests/fixtures/addresses-20261217.tsv.xz'
SHA256 = '31bdba7440ea224381a66ef651c8ae5ed21838aaa442a5953373d15696db188c'

def make(pbf, timetable, target):
    import osmium
    grid = defaultdict(list)
    with sqlite3.connect(timetable) as db:
        for city,lat,lon in db.execute("SELECT city,lat,lon FROM stops WHERE city<>'' ORDER BY id"):
            grid[int(lat*80),int(lon*80)].append((lat,lon,city))

    def town(lat,lon):
        a,b=int(lat*80),int(lon*80)
        best,city=1800**2,''
        for i in range(a-2,a+3):
            for j in range(b-2,b+3):
                for x,y,name in grid.get((i,j),()):
                    d=((x-lat)*111195)**2+((y-lon)*94000)**2
                    if d<best:best,city=d,name
        return city

    houses=set()
    streets=defaultdict(list)
    source=osmium.FileProcessor(str(pbf),osmium.osm.NODE|osmium.osm.WAY).with_locations()
    for e in source.with_filter(osmium.filter.KeyFilter('addr:street','highway')):
        tags=e.tags
        num=tags.get('addr:housenumber','').strip()
        road=tags.get('addr:street','') if num else ''
        if not road:
            if not e.is_way() or not tags.get('highway'):continue
            road=tags.get('name:he') or tags.get('name','')
            num=''
        if not re.search('[א-ת]',road) or len(road)>80 or len(num)>9:continue
        if e.is_node():
            if not e.location.valid():continue
            lat,lon=e.lat,e.lon
        else:
            pts=[(n.lat,n.lon) for n in e.nodes if n.location.valid()]
            if not pts:continue
            if num:
                lat,lon=[sum(v)/len(v) for v in zip(*pts)]
            else:
                mid=len(pts)//2
                lat,lon=pts[mid] if len(pts)%2 else [(x+y)/2 for x,y in zip(pts[mid-1],pts[mid])]
        city=tags.get('addr:city','') or town(lat,lon)
        if not city or not normal(city) or not normal(road):continue
        road,city,num=[' '.join(x.split()) for x in (road,city,num)]
        point=round(lat*1e5),round(lon*1e5)
        if num:houses.add((road,city,num,*point))
        streets[road,city].append(point)
    # Pick a representative point actually on a way or tagged building, never an arbitrary centroid.
    rows=list(houses)
    for (road,city),pts in streets.items():
        a,b=[sum(v)/len(v) for v in zip(*pts)]
        rows.append((road,city,'',*min(pts,key=lambda p:(p[0]-a)**2+(p[1]-b)**2)))
    with lzma.open(target,'wt',encoding='utf8') as f:
        for row in sorted(rows): print(*row,sep='\t',file=f)
    print(len(houses),'address pins',len(streets),'street anchors')

def create(target):
    with FIXTURE.open('rb') as raw:
        if hashlib.file_digest(raw,'sha256').hexdigest()!=SHA256:raise ValueError('Address index checksum')
    with sqlite3.connect(target) as db:
        db.executescript('''
        PRAGMA journal_mode=OFF;
        CREATE TABLE streets(id INTEGER PRIMARY KEY,street TEXT,area TEXT,road TEXT,town TEXT);
        CREATE TABLE pins(id INTEGER,number TEXT,lat INTEGER,lon INTEGER,PRIMARY KEY(id,number,lat,lon)) WITHOUT ROWID;
        CREATE VIEW addresses AS SELECT street,area,road,town,number,lat/100000.0 AS lat,lon/100000.0 AS lon FROM streets JOIN pins USING(id);
        ''')
        ids={}
        with lzma.open(FIXTURE,'rt',encoding='utf8') as f:
            for row in f:
                name,city,n,a,b=row.rstrip('\n').split('\t')
                if (name,city) not in ids:
                    ids[name,city]=len(ids)+1
                    db.execute('INSERT INTO streets VALUES(?,?,?,?,?)',(ids[name,city],name,city,normal(name),normal(city)))
                db.execute('INSERT OR IGNORE INTO pins VALUES(?,?,?,?)',(ids[name,city],normal(n),int(a),int(b)))
        db.execute('CREATE INDEX by_street ON streets(road,town)')
        db.execute('ANALYZE')
        db.commit()
    db.close()

if __name__=='__main__':make(*map(Path,sys.argv[1:]))
