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
