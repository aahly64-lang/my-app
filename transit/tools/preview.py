"""Create a standalone, disposable Expo project without modifying the parent app."""
import hashlib
from enrich import enrich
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
shutil.copytree(root/'preview/native',dest/'native')
write_java(dest/'native/Schema.java')
shutil.copyfile(root.parent/'tsconfig.json',dest/'tsconfig.json')
shutil.copyfile(root/'tests/screen.test.cjs',dest/'screen.test.cjs')
(dest/'src').mkdir()
(dest/'scripts').mkdir()
shutil.copyfile(root.parent/'scripts/gen-leaflet.js',dest/'scripts/gen-leaflet.js')
for name in ['theme.ts','colorUtil.ts']:
    shutil.copyfile(root.parent/'src'/name, dest/'src'/name)
shutil.copytree(root/'src', dest/'transit/src')
shutil.copyfile(db,dest/'israel.db')
enrich(dest/'israel.db')
with (dest/'israel.db').open('rb') as f:
    tag = hashlib.file_digest(f,'sha256').hexdigest()[:16]
(dest/'db-name.js').write_text(f"export default 'schedule-{tag}.db';\n")
print(dest)
