"""The timetable and addresses for the server's own search (supabase/functions/trips). Not used by the app.

python3 transit/tools/server_data.py OUT [GTFS.zip]   without an archive: the pinned timetable of the app
"""
import json
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

from address_index import create as create_addresses
from build import build
from data import snapshot
from enrich import enrich

# Walking estimates carry over between two timetables for stops that did not move, as on the phone.
KEEP_WALKS = """
INSERT OR IGNORE INTO main.walks SELECT w.* FROM old.walks w
JOIN old.stops a ON w.a=a.id JOIN old.stops b ON w.b=b.id
JOIN main.stops x ON x.id=a.id AND x.code=a.code AND x.lat=a.lat AND x.lon=a.lon
JOIN main.stops y ON y.id=b.id AND y.code=b.code AND y.lat=b.lat AND y.lon=b.lon;
CREATE INDEX IF NOT EXISTS walks_b ON walks(b);
"""

# Where "to Haifa" leads: the central station of a town when that is a busy one, else its busiest stop.
TOWNS = """
CREATE TABLE towns(town TEXT PRIMARY KEY, stop TEXT, stops INTEGER) WITHOUT ROWID;
WITH used AS (SELECT stop,count(*) n FROM visits GROUP BY stop),
busy AS (SELECT s.city,s.id,n,s.name LIKE '%מרכזית%' AND n>=0.4*max(n) OVER (PARTITION BY s.city) central,
         count(*) OVER (PARTITION BY s.city) stops FROM stops s JOIN used ON used.stop=s.id WHERE s.city<>''),
best AS (SELECT *,row_number() OVER (PARTITION BY city ORDER BY central DESC,n DESC,id) place FROM busy)
INSERT INTO towns SELECT city,id,stops FROM best WHERE place=1;
"""


def main(out, archive=None):
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        base = tmp / "base.db"
        shutil.copyfile(snapshot(), base)
        enrich(base)
        db = base
        if archive:
            db = tmp / "new.db"
            print(json.dumps(build(archive, db)))
            enrich(db)
            with sqlite3.connect(db) as d:
                d.execute("ATTACH ? AS old", (str(base),))
                d.executescript(KEEP_WALKS)
            d.close()
        with sqlite3.connect(db) as d:
            report = d.execute("SELECT firstDay,lastDay,(SELECT count(*) FROM stops),(SELECT count(*) FROM runs),(SELECT count(*) FROM walks) FROM meta").fetchone()
            # Half a country is worse than last week's timetable.
            if report[2] < 25000 or report[3] < 50000 or report[4] < 1000:
                raise SystemExit(f"Incomplete timetable: {report}")
            d.executescript(TOWNS)
            d.commit()
            d.execute("VACUUM")
        d.close()
        streets = tmp / "addresses.db"
        create_addresses(streets)
        # Not packed: a function on the server has little time, and unpacking takes a tenth of it.
        shutil.copyfile(db, out / "israel.db")
        shutil.copyfile(streets, out / "addresses.db")
        print(*report)


if __name__ == "__main__":
    main(Path(sys.argv[1]), *map(Path, sys.argv[2:3]))
