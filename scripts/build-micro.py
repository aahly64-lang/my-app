"""Builds src/microDb.json: vitamins & minerals per 100 g from צמרת (data/tzameret/mitzrachim.csv).
  t: one array per row of src/foodsDb.json (same order), c: the hand-written common foods (src/foods.ts),
  each matched to the closest צמרת food by name words + calories/protein/carbs/fat. Run after build-foods.py:
    python3 scripts/build-micro.py
"""
import csv, json, re, sys, math

KEYS = ['total_dietary_fiber', 'calcium', 'iron', 'magnesium', 'potassium', 'sodium', 'zinc', 'vitamin_a_re',
        'vitamin_c', 'vitamin_d', 'vitamin_e', 'thiamin', 'riboflavin', 'niacin', 'vitamin_b6', 'folate', 'vitamin_b12']

def num(v):
    try:
        x = float(v)
        return round(x, 2) if x < 10 else round(x, 1)
    except ValueError:
        return None

rows = list(csv.DictReader(open('data/tzameret/mitzrachim.csv', encoding='utf-8-sig')))
by_name = {}
for r in rows:
    name = re.sub(r'\s+', ' ', r['shmmitzrach']).strip().rstrip(',').strip()
    if name not in by_name:
        by_name[name] = r

db = json.load(open('src/foodsDb.json', encoding='utf-8'))
t = [[num(by_name[row[0]][k]) for k in KEYS] if row[0] in by_name else None for row in db]

# common foods: ['name', 'kind', kcal, p, c, f, s, ...]
src = open('src/foods.ts', encoding='utf-8').read()
common = re.findall(r"^    \['([^']+)', '[mdp]', ([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)", src, re.M)
MANUAL = {  # name in foods.ts → צמרת name prefix, when the automatic match is wrong
    'עוף טחון מבושל': 'בשר עוף, טחון, צלוי',
    'פסטרמה הודו': 'נקניק, פסטרמה הודו, יחיעם',
    'שווארמה הודו': 'שווארמה ביתית, מבשר הודו כהה',
    'בקר טחון 10% שומן (מבושל)': 'בשר בקר, טחון, מבושל',
    'בקר טחון 20% שומן (מבושל)': 'בשר בקר, טחון, מבושל',
    'סטייק אנטריקוט': 'סטייק בשר בקר, סטייק עין, אנטריקוט, צלוי',
    'קבב': 'קבב, מבשר בקר ללא תוספת שמן',
    'סלמון אפוי': 'דג סלמון אפוי ללא תוספת שומן',
    'טונה במים (קופסה)': 'דג טונה, משומר במים',
    'קלמארי': 'דיונון, (קלמרי) מבושל',
    'בולגרית 5%': 'גבינה בולגרית 5% שומן, מחלב בקר',
    'לבנה 5%': 'גבינה לבנה 5% שומן, טרה',
    'יוגורט 3%': 'יוגורט 3% שומן תנובה',
    'יוגורט יווני 0%': 'יוגורט, דנונה פרו, עשיר בחלבון',
    'יוגורט יווני 2%': 'יוגורט, דנונה פרו, עשיר בחלבון',
    'יוגורט חלבון 0%': 'יוגורט, דנונה פרו, עשיר בחלבון',
    'קפיר': 'יוגורט 3% שומן תנובה',
    'גרנולה': 'חטיף גרנולה, עם בוטנים שיבולת שועל',
    'לחם מלא': 'לחם חיטה מלאה, טרום נבוטה',
    'פיתה מלאה': 'פיתה ביתית מקמח מלא',
    'לאפה': 'פיתה, קלויה',
    'טורטייה': 'טורטיה, קמח לבן',
    'עדשים מבושלות': 'עדשים יבשים, מבושלים ללא מלח',
    'שעועית אדומה מבושלת': 'שעועית אדומה מבושלת, מקפוא',
    'שניצל צמחי': 'שניצל מן הצומח, סנפרוסט, טבעול',
    'עגבנייה': 'עגבניה, טריה',
    'פלפל אדום': 'פלפל אדום, טרי',
    'קישוא': 'קישואים, בהירים, טריים, עם קליפה',
    'חציל': 'חצילים טריים',
    'תפוח אדמה מבושל': 'תפוחי אדמה, מבושלים, ללא קליפה, עם מלח, ללא תוספת שומן',
    'תפוח אדמה אפוי': 'תפוחי אדמה, אפויים, עם מלח, קליפה נאכלה',
    'תפוח': 'תפוח עץ, עם קליפה (ללא ליבה)',
    'תפוז': 'תפוז, טרי',
    'אגס': 'אגס, טרי',
    'אננס': 'אננס, טרי',
    'תותים': 'תות שדה, טרי',
    'אשכולית': 'אשכולית, טריה',
    'טחינה מוכנה': 'טחינה גולמית, לא מדוללת',
    'חלב סויה': 'משקה סויה מועשר Soya, תנובה',
    'אבקת חלבון צמחית': 'חלבון, אפונה',
    'פיסטוקים': 'FFQ-אגוזים, שקדים, פיסטוקים',
    'אגוזי לוז': 'אגוזי לוז, בלי קליפה, לא קלויים',
    'קרקרים': 'קרקר מחיטה מלאה עם סובין',
    'גבינה לבנה 9%': 'גבינה לבנה 9% שומן, תנובה',
}
DILUTE = {'טחינה מוכנה': 0.5}  # prepared tahini ≈ half tahini, half water
words = lambda s: set(w for w in re.split(r'[\s,()/\-׳\'"%]+', s) if len(w) > 1)
cand = [(n, words(n), num(r['food_energy']) or 0, num(r['protein']) or 0, num(r['carbohydrates']) or 0, num(r['total_fat']) or 0, r)
        for n, r in by_name.items()]
c = {}
report = []
for name, kcal, p, cc, f in common:
    kcal, p, cc, f = map(float, (kcal, p, cc, f))
    if name in MANUAL:
        hit = next((x for x in cand if x[0].startswith(MANUAL[name])), None)
    else:
        ws = words(name)
        best, hit = 1e9, None
        for x in cand:
            ov = len(ws & x[1])
            if not ov:
                continue
            d = abs(kcal - x[2]) / 40 + abs(p - x[3]) / 4 + abs(cc - x[4]) / 6 + abs(f - x[5]) / 4
            score = d - 3 * ov / len(ws) + (0.5 if not x[0].startswith(name.split(' ')[0]) else 0)
            if score < best:
                best, hit = score, x
    if hit:
        k2 = DILUTE.get(name, 1)
        c[name] = [None if num(hit[6][k]) is None else num(num(hit[6][k]) * k2) for k in KEYS]
        report.append(f'{name}  →  {hit[0]}')
    else:
        report.append(f'{name}  →  ?')
json.dump({'t': t, 'c': c}, open('src/microDb.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
open(sys.argv[1] if len(sys.argv) > 1 else '/dev/null', 'w', encoding='utf-8').write('\n'.join(report))
print(len(t), sum(1 for x in t if x), len(c), file=sys.stderr)
