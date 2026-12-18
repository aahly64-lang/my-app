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

בלשונית מסלול לוחצים על שורת המוצא או היעד ומקלידים שם, מספר תחנה או יישוב. בחירה
מתבצעת בלחיצה על תוצאה. אפשר לבחור תאריך ושעה לפני בחירת התחנות או אחריה.

החיפוש הרגיל בודק נסיעות שמסתיימות בתוך שש שעות, עם עד החלפה אחת. החיפוש המדויק מחזיר עד 12 אפשרויות.
אם אין תוצאה הוא בודק נסיעות ישירות בתחנות סמוכות. אם גם אז אין חלופה והאפשרות ״ישיר בלבד״ כבויה,
מוצגות עד ארבע הצעות עם החלפה, כולל מעבר לתחנה אחרת עד 300 מטר בקו אווירי.
החיפוש מוגבל ועלול להחמיץ חלופות. יש לוודא בנפרד את דרך ההליכה ואת הזמן הנדרש למעבר.

## רכבות והליכה בגרסת הניסוי

כדי לנסוע ברכבת גם כשהמוצא והיעד הם תחנות אוטובוס, בחרו ״מסלול״ ואז ״עם רכבת״.
השאירו את ״ישיר בלבד״ כבוי אם דרוש אוטובוס לפני הרכבת או אחריה.
אפשר לסנן לרכבת ישראל או לרכבת עירונית ולראות עד שש אפשרויות עם עד שתי החלפות.
בחרו ״זמני הרכבת״ לצפייה בשעות המתוכננות לכל התחנות או ״פירוט המסלול״ להצגת שלבי הדרך.

בחיפוש תחנה או קו אפשר לסנן לפי רכבת ישראל, רכבת קלה, כרמלית ואוטובוס.
המסנן מתאפס במעבר לתחנה הבאה כדי לאפשר שילוב בין סוגי תחבורה. אפשר גם לחפש
״רכבת נבון״ או ״רכבת קלה יפו מרכז״. ברכבת הקלה שימו לב לכיוון הנסיעה ולמספר הרציף.

בלשונית מסלול אפשר לבחור ״הליכה״ ואז קצב רגיל או נינוח, או ״ללא הליכה״ כדי להיצמד
לתחנות המקוריות. מרחקי הליכה הם אומדנים מנתוני [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
בהיעדר נתונים יוצג מרחק בקו אווירי. כפתור המפה פותח בקשת מסלול רגלי ב־Google Maps
לפי שתי התחנות. התוצאה יכולה להיות שונה מהאומדן. יש לוודא מעברים ושילוט בתחנה עצמה.
להפקת המאגר ולפרטי הרישיון ראו [תיעוד הנתונים](tests/fixtures/README.md).

## תצוגה מבודדת באנדרואיד

נדרשים מאגר שהופק בשלב הקודם ו־Node 24. מתיקיית הפרויקט

```sh
preview=$(python3 transit/tools/preview.py)
cd "$preview"
npm install --ignore-scripts --no-fund --no-audit
npm run check
npm test
npm run bundle
template=$(npm pack --silent expo-template-bare-minimum@52.0.79)
CI=1 npx expo prebuild --platform android --no-install --template "./$template"
# Standalone test package on a configured Android build host
cd android
./gradlew assembleRelease --no-daemon -PreactNativeArchitectures=arm64-v8a,armeabi-v7a
```

הסקריפט יוצר תיקייה זמנית עם עותק של מסך התחבורה וערכת הצבעים. בהתקנה חדשה יש להריץ שוב כדי לאסוף את השינויים.
חבילת הניסוי מסומנת com.avi.personalboard.transitpreview. אין להשתמש בחתימת הבדיקה להפצת ייצור.
גרסת הניסוי מכילה לוח סטטי. רענון הנתונים נעשה בבנייה חוזרת. אין שימוש במפתחות של האפליקציה.
