"""Prepare the timetable and address files that ship with an app."""
import hashlib
import lzma
import shutil
import sqlite3
from pathlib import Path

from address_index import create as create_addresses, SHA256 as ADDRESS_TAG
from enrich import enrich
from geometry import enrich_geometry, enrich_walk_geometry, enrich_rail_geometry

root = Path(__file__).resolve().parents[1]
fixtures = root/'tests/fixtures'
SNAPSHOT = fixtures/'il-20261217.sqlite.xz'
SHA256 = '90a7ec11dfab6ab19a5f59f896be393c5ecb359d418c60139ec1998575b6cdc3'

def snapshot():
    """The pinned national timetable, unpacked once."""
    db = root/'.cache/israel.db'
    if not db.is_file():
        db.parent.mkdir(exist_ok=True)
        with lzma.open(SNAPSHOT) as packed:
            data = packed.read()
        if hashlib.sha256(data).hexdigest() != SHA256:
            raise SystemExit('The pinned timetable is damaged')
        db.write_bytes(data)
    return db

def build(dest):
    """Write israel.db and addresses.db to dest. Returns the version tag of each."""
    db = dest/'israel.db'
    shutil.copyfile(snapshot(), db)
    enrich(db)
    with sqlite3.connect(db) as d:
        enrich_geometry(d, fixtures/'geometry-20261217.tsv.xz')
        enrich_walk_geometry(d, fixtures/'walk-geometry-20261217.tsv.xz')
        enrich_rail_geometry(d, fixtures/'rail-geometry-20261217.tsv.xz')
    with db.open('rb') as f:
        tag = hashlib.file_digest(f, 'sha256').hexdigest()[:16]
    (dest/'addresses.db').unlink(missing_ok=True)
    create_addresses(dest/'addresses.db')
    return tag, ADDRESS_TAG[:16]
