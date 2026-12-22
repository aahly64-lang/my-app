"""Reconstruct actual indexed public OSM paths. Only retain paths matching pinned distance/flags."""
import lzma
import sqlite3
import sys
from pathlib import Path
from walks import PLAZAS,graph,walk_index
from geometry import encode,simplify
def build(pbf,db,output):
    with sqlite3.connect(db) as d:
        stops={r[0]:(PLAZAS.get(r[1],r[2:]),r[1] in PLAZAS) for r in d.execute('SELECT id,code,lat,lon FROM stops WHERE EXISTS(SELECT 1 FROM visits WHERE stop=stops.id) ORDER BY id')}
        expected={(a,b):(m,f) for a,b,m,f in d.execute('SELECT a,b,meters,flags FROM walks')}
        digest=d.execute('SELECT digest FROM meta').fetchone()[0]
    links,coords=graph(str(pbf))
    count=0
    with lzma.open(output,'wt',encoding='ascii') as f:
        f.write(digest+'\n')
        for a,b,m,flags,path in walk_index(stops,links,coords,True):
            if expected.get((a,b))!=(m,flags) or len(path)<2:continue
            line=encode(simplify(path))
            f.write(f'{a}\t{b}\t{line}\n');count+=1
    print('Verified footpath geometries',count,'of',len(expected))
if __name__=='__main__':build(*map(Path,sys.argv[1:]))
