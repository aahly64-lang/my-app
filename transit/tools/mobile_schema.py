"""Generate table definitions for the native importer from the shared feed schema."""
import json
from build import SCHEMA, INDEXES
from geometry import SCHEMA as GEOMETRY_SCHEMA

FINISH = """
CREATE TABLE walks(a TEXT,b TEXT,meters INTEGER,flags INTEGER,PRIMARY KEY(a,b)) WITHOUT ROWID;
INSERT INTO main.walks SELECT w.* FROM old.walks w
JOIN old.stops a ON w.a=a.id JOIN old.stops b ON w.b=b.id
JOIN main.stops x ON x.id=a.id AND x.code=a.code AND x.lat=a.lat AND x.lon=a.lon
JOIN main.stops y ON y.id=b.id AND y.code=b.code AND y.lat=b.lat AND y.lon=b.lon;
CREATE INDEX walks_b ON walks(b);
UPDATE routes SET line=coalesce((SELECT min(head) FROM patterns WHERE route=routes.id HAVING count(distinct head)=1),'') WHERE mode=2 AND line='';
UPDATE patterns SET head=coalesce((SELECT s.name FROM visits v JOIN stops s ON s.id=v.stop WHERE v.pattern=patterns.id ORDER BY seq DESC LIMIT 1),head)
WHERE route IN (SELECT id FROM routes WHERE mode=2 OR (mode=0 AND patterns.head=''));
UPDATE stops SET search=search||' תל אביב סבידור מרכז' WHERE code='17038';
UPDATE stops SET search=search||' תל אביב השלום עזריאלי' WHERE code='17046';
UPDATE stops SET search=search||' נמל תעופה בן גוריון' WHERE code='17090';
UPDATE stops SET search=search||' חיפה' WHERE code IN ('17020','17018','17010','17008','17123');
PRAGMA main.user_version=1;
ANALYZE main;
"""
def split(s):
    return [v.strip() for v in s.split(';') if v.strip()]

tables = [v for v in split(SCHEMA + GEOMETRY_SCHEMA) if v.startswith("CREATE TABLE")]
finish = [v for v in split(INDEXES) if v.startswith("CREATE INDEX")] + split(FINISH)

def write_java(path):
    def array(name, values):
        items = ',\n'.join(json.dumps(v,ensure_ascii=False) for v in values)
        return f'static final String[] {name} = {{\n{items}\n}};\n'
    path.write_text('package il.board.transit;\nfinal class Schema {\n'+array('TABLES',tables)+array('FINISH',finish)+'}\n',encoding='utf-8')
