#!/usr/bin/env python3
"""Builds src/foodsDb.json from the Israeli Ministry of Health national nutrition table (צמרת, data.gov.il,
open licence). Input: data/tzameret/mitzrachim.csv + yehidot_lemitzrachim.csv. Values are per 100 g.
Row: [name, cat, kind m/d/p, kcal, protein, carbs, fat, sugars (-1 = unknown), kosher 1/0, unitLabel, unitGrams]"""
import csv, json, re, sys, collections

SRC = 'data/tzameret/'
rows = list(csv.DictReader(open(SRC + 'mitzrachim.csv', encoding='utf-8-sig')))
units = collections.defaultdict(dict)
for u in csv.DictReader(open(SRC + 'yehidot_lemitzrachim.csv', encoding='utf-8-sig')):
    try:
        units[u['mmitzrach']][u['mida']] = float(u['mishkal'])
    except ValueError:
        pass
UNIT_PREF = [('103', 'יחידה'), ('100', 'יחידה'), ('502', 'פרוסה'), ('500', 'פרוסה'), ('1226', 'פיתה'), ('1224', 'לחמניה'),
             ('603', 'גביע'), ('600', 'גביע'), ('1222', 'חטיף'), ('1219', 'חטיף')]

def cat_of(g2):
    g = int(g2)
    if g in (11, 12, 14): return 'חלב וגבינות'
    if g == 13: return 'מתוקים וחטיפים'
    if g in (21, 22, 23, 25): return 'בשר'
    if g == 24: return 'עוף והודו'
    if g == 26: return 'דגים'
    if g in (27, 28): return 'מנות ומרקים'
    if 31 <= g <= 39: return 'ביצים'
    if g == 41: return 'קטניות וטבעוני'
    if 42 <= g <= 44: return 'אגוזים וזרעים'
    if g == 53 or g == 91: return 'מתוקים וחטיפים'
    if g == 58: return 'מנות ומרקים'
    if 50 <= g <= 57: return 'דגנים ולחם'
    if 61 <= g <= 69: return 'פירות'
    if 71 <= g <= 79: return 'ירקות'
    if 81 <= g <= 83: return 'שמנים ורטבים'
    if g in (92, 93): return 'משקאות'
    return None

PARVE = ['פרווה', 'לא חלבי', 'קצפת צמחית', 'שמנת צמחית', 'גבינה צמחית', 'טבעוני', 'טופו', 'מן הצומח']
NOT_MEAT = PARVE + ['בטעם', 'טבעול', 'צמחי', 'קוקוס', 'סויה']
NOT_MILK = r'חלב (קוקוס|סויה|שקדים|אורז|שיבולת|צמחי|שועל)'
DAIRY = r'(גבינ|(^|[ ,(])[ובה]?חמאה($|[ ,)])|שמנת|יוגורט|^לבנה|קצפת|חלבי|מוצרל|פרמזן|ריקוטה|קוטג|לאבנה|קשקבל|צ\'דר|פטה|בולגרית|מסקרפונה|גאודה|חלב(?!ון|ה))'
MEAT = r'(בשר|עוף|הודו|נקניק|קבב|שווארמה|כבד |פסטרמה|המבורגר|קציצות בקר)'
NOT_KOSHER = r'(חזיר|בייקון|פרושוטו|שרימפ|סרטן|לובסטר|צדפ|קלמר|תמנון|פירות ים|מולים|סקאלופ|אויסטר|שבלול)'
SKIP = r'(^FFQ|מחית לתינוקות|תמ"ל|תרכובת מזון לתינוקות|^מים|תבלינים|^תוסף)'

def num(v):
    try: return round(float(v), 1)
    except ValueError: return None

out, seen = [], set()
stats = collections.Counter()
for r in rows:
    name = re.sub(r'\s+', ' ', r['shmmitzrach']).strip().rstrip(',').strip()
    code = r['smlmitzrach']
    cat = cat_of(code[:2]) if len(code) >= 2 else None
    if not cat or re.search(SKIP, name) or name in seen:
        stats['skip'] += 1; continue
    kcal, p, c, f, s = (num(r[k]) for k in ('food_energy', 'protein', 'carbohydrates', 'total_fat', 'total_sugars'))
    if kcal is None or p is None or c is None or f is None or (kcal == 0 and p == 0 and c == 0 and f == 0):
        stats['nodata'] += 1; continue
    if s is None: s = 0 if c < 1 else -1
    g = int(code[:2])
    low = name
    parve_hint = any(w in low for w in PARVE)
    milk_text = re.sub(NOT_MILK, '', low)
    has_d = bool(re.search(DAIRY, milk_text)) and not parve_hint
    if 81 <= g <= 83 and 'בטעם' in low: has_d = False
    has_m = (21 <= g <= 25) or (bool(re.search(MEAT, low)) and not any(w in low for w in NOT_MEAT))
    if g in (27, 28) and re.search(r'(דג|טונה|סלמון|סרדין|בקלה)', low) and not re.search(MEAT, low): has_m = False
    if g == 26: has_m = False
    if 11 <= g <= 14 and not parve_hint: has_d = True
    kind = 'm' if has_m else 'd' if has_d else 'p'
    kosher = not (g == 22 or re.search(NOT_KOSHER, low) or (has_m and has_d))
    unit = None
    for code_u, label in UNIT_PREF:
        w = units[r['Code']].get(code_u)
        if w and 5 <= w <= 300:
            unit = (label, round(w)); break
    row = [name, cat, kind, round(kcal), p, c, f, s, 1 if kosher else 0]
    if unit: row += [unit[0], unit[1]]
    out.append(row); seen.add(name)
    stats[kind] += 1
    if not kosher: stats['notkosher'] += 1

json.dump(out, open('src/foodsDb.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(out), dict(stats), file=sys.stderr)
