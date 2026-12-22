"""Turn the checked-out app into a trial copy that installs beside the real one. Used by CI only: never commit the result."""
import json
from pathlib import Path

from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1]
path = root/'app.json'
config = json.loads(path.read_text(encoding='utf-8'))
expo = config['expo']
expo['name'] = 'ניסיון · כלים'
expo['slug'] += '-trial'
android = expo['android']
android['package'] += '.trial'
android['adaptiveIcon']['backgroundColor'] = '#0F766E'
# Files shared from other apps keep going to the real app only.
android.pop('intentFilters', None)
path.write_text(json.dumps(config, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

# The launcher uses the adaptive icon; older launchers use this one.
icon = Image.open(root/'assets/icon.png').convert('RGB')
ImageDraw.Draw(icon).rectangle([0, 0, icon.width, icon.height], outline='#0F766E', width=90)
icon.save(root/'assets/icon.png')
print('trial copy:', android['package'])
