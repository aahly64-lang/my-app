"""Derive approximate national rail geometry from public railway tracks, not live train positions."""
import heapq
import lzma
import math
import sqlite3
import sys
from collections import defaultdict
from pathlib import Path
from geometry import encode,simplify
from walks import distance
def build(pbf,db,output):
    import osmium
    with sqlite3.connect(db) as d:
        stops={i:(lat,lon) for i,lat,lon in d.execute('select id,lat,lon from stops where id in(select v.stop from visits v join patterns p on p.id=v.pattern join routes r on r.id=p.route where r.mode=2)')}
        pairs={tuple(sorted((a,b))) for a,b in d.execute('''select distinct v.stop, next.stop from visits v join visits next on next.pattern=v.pattern and next.seq=(select min(seq) from visits where pattern=v.pattern and seq>v.seq) join patterns p on p.id=v.pattern join routes r on p.route=r.id where r.mode=2 and v.stop<>next.stop''')}
        digest=d.execute('select digest from meta').fetchone()[0]
    coords={};links=defaultdict(list)
    source=osmium.FileProcessor(str(pbf),osmium.osm.NODE|osmium.osm.WAY).with_locations()
    for way in source.with_filter(osmium.filter.KeyFilter('railway')):
        if not way.is_way() or way.tags.get('railway')!='rail' or way.tags.get('service') in ('yard','spur','siding') or way.tags.get('construction')=='rail':continue
        prev=None
        for node in way.nodes:
            if not node.location.valid():prev=None;continue
            key=node.ref;coords[key]=(node.lat,node.lon)
            if prev is not None and prev!=key:
                cost=distance(coords[prev],coords[key])
                links[prev].append((key,cost));links[key].append((prev,cost))
            prev=key
    print('Rail nodes',len(coords),'pairs',len(pairs),flush=True)
    access={}
    for ident,p in stops.items():
        candidates=sorted((distance(p,xy),node) for node,xy in coords.items() if abs(xy[0]-p[0])<.004 and abs(xy[1]-p[1])<.005)
        access[ident]=[(m,node) for m,node in candidates[:5] if m<=350 and m<=candidates[0][0]+120] if candidates else []
    count=0
    with lzma.open(output,'wt',encoding='ascii') as f:
        f.write(digest+'\n')
        for a,b in sorted(pairs):
            ends={node:m for m,node in access[b]};queue=[(m*3,node,-1) for m,node in access[a]];heapq.heapify(queue)
            seen={};best=None;bestcost=float('inf')
            direct=distance(stops[a],stops[b])
            while queue:
                cost,node,prev=heapq.heappop(queue)
                if cost>=bestcost or cost>max(3000,direct*3.3+1000):break
                if node in seen:continue
                seen[node]=prev
                if node in ends and cost+ends[node]*3<bestcost:
                    best=node;bestcost=cost+ends[node]*3
                for nxt,c in links[node]:
                    if nxt not in seen:heapq.heappush(queue,(cost+c,nxt,node))
            if best is None:continue
            path=[]
            while best!=-1:path.append(coords[best]);best=seen[best]
            if len(path)<2:continue
            path.reverse()
            f.write(a+'\t'+b+'\t'+encode(simplify(path))+'\n');count+=1
    print('Rail pairs routed',count,'of',len(pairs))
if __name__=='__main__':build(*map(Path,sys.argv[1:]))
