# תחבורה ציבורית בישראל

פיתוח נפרד עבור Personal Board בענף `feature/smart-transit`. נקודת ההמשך היא [HANDOVER.md](docs/HANDOVER.md).
הקוד והבדיקות בתיקייה זו עצמאיים. אין שינוי במסך המסמכים או בהפצת האפליקציה.

## בניית מאגר מקומי

מתיקיית השורש עם Python 3.11 ומעלה, ללא חבילות נוספות

```sh
python3 transit/tests/test_import.py
python3 transit/tools/build.py
# alternatively, reuse a local copy
python3 transit/tools/build.py --zip /path/to/israel-public-transportation.zip
```

הקובץ המופק הוא `transit/.cache/israel.db`. יש לחדש אותו מנתוני המקור לפני בדיקות מול לוחות עדכניים.
המידע הוא לוח זמנים מתוכנן, כולל מגבלות עלייה וירידה. אין כאן חיזוי או אימות שנסיעה יצאה בפועל.

[משרד התחבורה](https://www.gov.il/he/pages/gtfs_general_transit_feed_specifications) ·
[המאגר הרשמי](https://gtfs.mot.gov.il/gtfsfiles/) ·
[מפרט GTFS](https://gtfs.org/documentation/schedule/reference/)

## בדיקת מנוע הנסיעות

Node 24 and Python 3.11+ from repository root

```sh
python3 transit/tests/test_import.py --fixture
node --test transit/tests/queries.test.mjs
# Optional national regression after building israel.db
CHECK_MOT=1 node --test transit/tests/queries.test.mjs
```

החיפוש מחזיר עד 12 אפשרויות בטווח שש שעות לפי שעת הגעה. ההחלפה היא באותו מזהה תחנה,
עם המתנה של 5 עד 45 דקות. זהו חיפוש מוגבל שיכול להחמיץ חלופות, ללא הליכה או אימות אפשרות המעבר בשטח.
