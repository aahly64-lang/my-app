"""Prepare a copy of the timetable for the standalone preview, never mutate the source."""

import csv
import hashlib
import io
import lzma
import re
import sqlite3
import sys
import zipfile
from pathlib import Path

FIXTURES = Path(__file__).resolve().parents[1] / "tests/fixtures"
WALKS = FIXTURES / "walks-20261217.tsv.xz"
PLATFORMS = FIXTURES / "platforms-20261217.tsv"
INDEX_HASH = "09848d6bf5fd5dcd660544cc9efbfafbf7725097860f003f8d529032ec0c4ed6"


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def platforms(source, output):
    with zipfile.ZipFile(source) as archive, output.open("w", encoding="utf8") as out:
        print(digest(source), file=out)
        rows = csv.DictReader(
            io.TextIOWrapper(archive.open("stops.txt"), encoding="utf-8-sig")
        )
        for row in rows:
            platform = re.search(r"רציף:\s*(\d+)\s+קומה:", row["stop_desc"])
            if platform and int(platform[1]):
                print(row["stop_id"], platform[1], sep="\t", file=out)


def enrich(path):
    version = digest(path)
    with sqlite3.connect(path) as db:
        (feed,) = db.execute("SELECT digest FROM meta").fetchone()
        db.execute(
            "CREATE TABLE walks(a TEXT,b TEXT,meters INTEGER,flags INTEGER,PRIMARY KEY(a,b)) WITHOUT ROWID"
        )
        if digest(WALKS) != INDEX_HASH:
            raise ValueError("Walking index checksum mismatch")
        with lzma.open(WALKS, "rt", encoding="ascii") as file:
            if file.readline().strip() == version:
                db.executemany(
                    "INSERT INTO walks VALUES (?,?,?,?)",
                    (row.strip().split("\t") for row in file),
                )
                db.execute("CREATE INDEX walks_b ON walks(b)")
            else:
                print(
                    "Skipping walking estimates for a different schedule",
                    file=sys.stderr,
                )
        with PLATFORMS.open(encoding="utf8") as file:
            if file.readline().strip() == feed:
                for line in file:
                    stop, number = line.strip().split("\t")
                    if not number.isdecimal():
                        raise ValueError("Invalid platform")
                    db.execute(
                        "UPDATE stops SET name=name || ' · רציף ' || ? WHERE id=?",
                        (number, stop),
                    )
        # The national railway stores the train number as the headsign. Present
        # only unambiguous numbers and derive the direction from the final call.
        db.execute("""UPDATE routes SET line=coalesce((SELECT min(head) FROM patterns
                   WHERE route=routes.id HAVING count(distinct head)=1),'')
                   WHERE mode=2 AND line='' """)
        db.execute("""UPDATE patterns SET head=coalesce((SELECT s.name FROM visits v
                  JOIN stops s ON s.id=v.stop WHERE v.pattern=patterns.id ORDER BY seq DESC LIMIT 1),head)
                  WHERE route IN (SELECT id FROM routes WHERE mode=2 OR (mode=0 AND patterns.head=''))""")
        db.execute(
            """UPDATE stops SET search=search||' תל אביב סבידור מרכז' WHERE code='17038'"""
        )
        db.execute(
            """UPDATE stops SET search=search||' תל אביב השלום עזריאלי' WHERE code='17046'"""
        )
        db.execute(
            """UPDATE stops SET search=search||' נמל תעופה בן גוריון' WHERE code='17090'"""
        )
        db.execute(
            """UPDATE stops SET search=search||' חיפה' WHERE code IN ('17020','17018','17010','17008','17123')"""
        )
    db.close()


if __name__ == "__main__":
    platforms(Path(sys.argv[1]), PLATFORMS)
