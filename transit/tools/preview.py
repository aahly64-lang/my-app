"""Create a standalone, disposable Expo project without modifying the parent app."""
from data import build
import json
import os
from mobile_schema import write_java
import shutil
from pathlib import Path
from tempfile import mkdtemp

root = Path(__file__).resolve().parents[1]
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
for name in ['theme.ts','colorUtil.ts','perf.tsx']:
    shutil.copyfile(root.parent/'src'/name, dest/'src'/name)
shutil.copytree(root/'src', dest/'transit/src')
tag, address_tag = build(dest)
(dest/'db-name.js').write_text(f"export default 'schedule-{tag}.db';\n")
(dest/'address-name.js').write_text(f"export default 'addresses-{address_tag}.db';\n")
print(dest)
