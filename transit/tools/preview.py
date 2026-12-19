"""Create a standalone, disposable Expo project without modifying the parent app."""
import hashlib
from address_index import create as create_addresses, SHA256 as ADDRESS_TAG
import json
import os
from enrich import enrich
from geometry import enrich_geometry, enrich_walk_geometry, enrich_rail_geometry
import sqlite3
from mobile_schema import write_java
import shutil
from pathlib import Path
from tempfile import mkdtemp

root = Path(__file__).resolve().parents[1]
db = root/'.cache/israel.db'
if not db.is_file():
    raise SystemExit('Run python3 transit/tools/build.py first')
dest = Path(mkdtemp(prefix='board-transit-'))
for name in ['app.json','index.js','metro.config.js','package.json','withUpdates.js']:
    shutil.copyfile(root/'preview'/name, dest/name)
# The SDK is native, not Maps JavaScript or Routes. The preview has its own package
# and signer, so the key must allow that identity in Google Cloud.
config = json.loads((dest/'app.json').read_text())
main = json.loads((root.parent/'app.json').read_text())
key = os.environ.get('TRANSIT_ANDROID_MAPS_KEY') or main.get('expo',{}).get('android',{}).get('config',{}).get('googleMaps',{}).get('apiKey')
if not key or not key.startswith('AIza'):
    raise SystemExit('Configure an Android Maps SDK key for the preview')
config['expo']['android']['config'] = {'googleMaps': {'apiKey': key}}
(dest/'app.json').write_text(json.dumps(config,ensure_ascii=False,indent=2)+'\n')
shutil.copytree(root/'preview/native',dest/'native')
write_java(dest/'native/Schema.java')
shutil.copyfile(root.parent/'tsconfig.json',dest/'tsconfig.json')
shutil.copyfile(root/'tests/screen.test.cjs',dest/'screen.test.cjs')
(dest/'src').mkdir()
for name in ['theme.ts','colorUtil.ts']:
    shutil.copyfile(root.parent/'src'/name, dest/'src'/name)
shutil.copytree(root/'src', dest/'transit/src')
shutil.copyfile(db,dest/'israel.db')
enrich(dest/'israel.db')
with sqlite3.connect(dest/'israel.db') as d:
    enrich_geometry(d, root/'tests/fixtures/geometry-20261217.tsv.xz')
    enrich_walk_geometry(d,root/'tests/fixtures/walk-geometry-20261217.tsv.xz')
    enrich_rail_geometry(d,root/'tests/fixtures/rail-geometry-20261217.tsv.xz')
with (dest/'israel.db').open('rb') as f:
    tag = hashlib.file_digest(f,'sha256').hexdigest()[:16]
(dest/'db-name.js').write_text(f"export default 'schedule-{tag}.db';\n")
create_addresses(dest/'addresses.db')
(dest/'address-name.js').write_text(f"export default 'addresses-{ADDRESS_TAG[:16]}.db';\n")
print(dest)
