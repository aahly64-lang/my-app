# המשך הפיתוח

**מצב השילוב נכון ל־19.12.2026 עדיין ממתין להשלמת כל היכולות ובדיקות הקבלה.**

לפי בקשת המשתמש התחבורה תישאר עצמאית עד לתפקוד מלא. בניית APK מוצלחת לבדה אינה מספיקה.
לפני חיבור כלשהו לאפליקציה יש לעבור על [תנאי הקבלה](TASKS.md), לוודא תוצאות מתועדות ולדווח על כל פער.
כל עוד יש פער, ממשיכים בבנייה ובבדיקות של גרסת התחבורה הנפרדת בלבד.

לעבוד בענף feature/smart-transit בלבד. לבדוק את ראש הענף ואת השינויים מאז נקודת ההמשך.
לקרוא את PROJECT_SPEC.md, TASKS.md ו־TESTS.md כאן. לשמור קוד ובדיקות בכל אבן דרך ולעדכן מסמך זה.
המאגר המקומי זמני. הוראות יצירה מחדש ב־../README.md.
השלב הבא הוא בדיקת APK עצמאי, ובהמשך רענון הלוח בלי לבנות מחדש, הליכה בין תחנות ותכנון מורחב.
אין למזג או להפעיל את תהליך ההפצה הראשי בשלב זה.

בסיס הפיתוח 1.50.0. בזמן העבודה main התקדם ל־1.50.1 בתיקון תזכורות נפרד. לא להחליף קבצים בגרסאות ישנות.
גרסת הניסוי נוצרת באמצעות tools/preview.py מהתיקייה transit. יש לשמור על מזהה התקנה נפרד.
הבדיקות כוללות Python 3.11+, Node 24 עם node:sqlite ובדיקה על המאגר הארצי. לוח הדוגמה פג ב־17.01.2027.
לפני עבודה חדשה לבדוק את התאריך ולבנות לוח עדכני לפי README.md.

מאז הבסיס הגיע main גם לגרסה 1.51.0. לבדוק שוב את מצב שתי הגרסאות לפני כל שילוב.
תהליך הבנייה הניסיוני נמצא בקובץ .github/workflows/transit-preview.yml. הוא מופעל בענף הניסוי כאשר קובץ זה או transit/preview/app.json משתנים.
גרסת קוד f134fb7e הועברה לבנייה נפרדת לפני שיפור הביצועים בשאילתות. בדקו את תוצאת הריצה ואת תוקף הקובץ.

ריצה 50287239870 נכשלה בחיבור לאתר המשרד. בניית הניסוי משתמשת כעת בעותק דחוס ומאומת מ־17.12.2026.
לפני בנייה חוזרת יש לבדוק את תוקף הלוח ולקרוא את tests/fixtures/README.md.

## נקודת המשך עדכנית מ־18.12.2026

בנייה מוצלחת של גרסת ניסוי 0.1.0 מהקומיט ccbe730d בריצה 50288672654. פירוט ואימות ב־TESTS.md.
הבדיקה הבאה היא פתיחת המאגר במכשיר, כולל במצב טיסה, ואז בדיקת המיקום והניווט הפנימי.
במקביל, לפתח רענון לוח מאומת ללא תלות בחבילת התקנה חדשה, עם בדיקות תפוגה והחלפה אטומית.
להרחיב את מנוע המסלול למעבר רגלי בין תחנות רק על סמך דרכי הליכה מתאימות.
אין עדיין תחזיות SIRI, מפות, כתובות או ניווט פעיל. טרם חוברו התראות והיומן.

בעת בניית הניסוי main הגיע ל־1.52.0 בקומיט 81a1caf6 ובו שינויים ב־App.tsx וב־DocsTab.tsx.
בעת השילוב העתידי יש לקרוא מחדש את הקוד העדכני ולשמר את עורך העמודים, השיתוף והגיבויים.
הגרסה הניסיונית נשארת נפרדת בשלב זה. אין להריץ את Build APK הראשי לצורך ניסוי.

## גרסת ניסוי 0.2.0

קוד d304b4d7. בחירת המועד מופיעה ב״מתי יוצאים?״ במסלול ובלוח התחנה. לבדיקת מכשיר יש לוודא
שהשעה והתאריך נשמרים לאחר מעבר בין השדות, שביטול משאיר את הבחירה וש״עכשיו״ חוזר לשעה הנוכחית.
לבדוק גם תחנות בעלות שמות דומים בכיוונים מנוגדים. החלופות הן הצעות לתחנות בלבד.
תנאי הקבלה נשארו בתוקף. אין לחבר לאפליקציה הראשית.
גרסת 0.2.0 נבנתה ואומתה בריצה 50341071165. גרסה 0.1.0 הותקנה בעבר. בדיקת העדכון במכשיר עוד פתוחה.

## גרסת ניסוי 0.3.0

הקוד בקומיט 338e46b0. הבדיקה הבאה במכשיר היא לחיצה על כל שורת מוצא ויעד, פתיחת המקלדת,
בחירה מתוך הרשימה באותה שורה, ביטול, החלפת כיוון ושמירה על התאריך והשעה.
בנסיעה עם מעבר לתחנה אחרת יש לבדוק את מספרי התחנות בשני הקווים ואת ההפרדה בין יעד מדויק
לתחנת ירידה קרובה. המרחקים בקו אווירי. המעבר אינו מאומת לפי רשת דרכים או נגישות.
ההצעות מוגבלות להחלפה אחת. עדיין נדרשים עדכוני מאגר, ניתוב הליכה ובדיקות הקבלה לפני חיבור.

חבילת 0.3.0 נבנתה בריצה 50352988943. אימות החתימה, הגרסה, הלוח וההרשאות מתועד ב־TESTS.md.

## גרסת ניסוי 0.4.0

המשתמש אישר שהניסוי הקודם 0.3.0 עובד במכשיר. הקוד החדש בקומיט 7ddba547.
בעדכון הזה הכנת הניסוי מעשירה עותק זמני של המאגר. שמות הרציפים ומרחקי ההליכה מתאימים לגרסת
נתוני המקור בלבד. בעת רענון הלוח יש לרענן גם אותם לפי tests/fixtures/README.md.
במכשיר יש לבדוק שדרוג תוך שמירה על מועדפים, חיפוש רכבות לפי תחנה ומספר, כיוונים ברכבת הקלה,
מעבר משולב מאוטובוס לרכבת, פתיחת מפות וחזרה למסלול. יש לוודא שהלוח והאומדנים זמינים במצב טיסה.
במעבר בקומה אחרת יש לבדוק בפועל את זמן ההגעה לרציף ואת השילוט. המפות נפתחות בשירות חיצוני לפי בקשה.
הגרסה נותרה עצמאית. יש להמשיך בבדיקות הליכה, עדכוני מאגר ושאר תנאי הקבלה לפני השילוב.

בנייה 50360494881 הסתיימה בהצלחה. חבילת הניסוי בגרסה 0.4.0 נבדקה מול לוח המקור
והנתונים שחולצו מהחבילה. חתימת הבדיקה תואמת ל־0.3.0. תוצאות הבדיקה מתועדות ב־TESTS.md.

## גרסת ניסוי 0.5.0

קוד e81213a5. המצב ״עם רכבת״ במתכנן פועל בנפרד ממסנני החיפוש של התחנות.
במכשיר יש לבחור שתי תחנות אוטובוס, להשאיר ״ישיר בלבד״ כבוי ולבדוק בנפרד רכבת ישראל ורכבת
עירונית. לחיצה על ״זמני הרכבת״ מציגה את כל עצירות הנסיעה, גם מחוץ למקטע הנבחר.
יש לבדוק שחזרה שומרת על אמצעי התחבורה, היום והשעה וששינוי השעה מחליף את התוצאות.
תכנון עם רכבת מאפשר עד שתי החלפות ובדיקה של חיבורים רגליים. חיפוש רגיל נשאר עם עד החלפה אחת.
תנאי הקבלה עדיין פתוחים. יש לבדוק מעבר רגלי ומרווחים בפועל, בפרט בתחנות רכבת עמוקות ומחלפים,
ולהמשיך בהקמת תהליך עדכון הלוח לפני השילוב באפליקציה הראשית.

ריצה 50392078643 עברה בהצלחה בגרסה 0.5.0. פרטי החבילה ב־TESTS.md.
הגרסה הנפרדת נשמרת עם אותו מזהה התקנה ואותה חתימה של 0.4.0.

## גרסת ניסוי 0.6.0

הקוד בקומיט 3702ac0a. ברירת המחדל היא ״כל המסלולים״. לפני בדיקת מכשיר יש לוודא
שבתחתית המסך מופיעה גרסה 0.6.0. יש לבדוק נסיעה עם רכבת לצד אוטובוסים בלי להחליף מצב,
את כפתור ״כל הרכבות״, שעה ללא שירות, שינוי יום ופעולה עם ״ישיר בלבד״.
במכשיר יש לנסות מיקום מדויק ומשוער, סירוב להרשאה, שירותי מיקום כבויים, עדכון מיקום,
היפוך כיוון וביטול בזמן המתנה. יש לבדוק שהרשאות ומועדפים קיימים נשמרים בשדרוג.
לא בוצעה בדיקת חיישן במכשיר. בדיקות הקבלה, רענון לוח ותיקוף הליכות עדיין פתוחים.

גרסת הניסוי 0.6.0 נבנתה בריצה 50395379424. חתימת הבדיקה תואמת ל־0.5.0.
פירוט אימות הקובץ ותוצאות הבדיקות נמצאים ב־TESTS.md.

## גרסת ניסוי 0.7.0

קוד 7062a15d. בחיפוש ״כל המסלולים״ מוצגים כרטיסים לפי שעת העלייה הראשונה. הסינון
והמיון נמצאים מעל התוצאות. המספר בכותרת כולל את הכרטיסים שזמינים בלחיצה על ״עוד מסלולים״.
בחיפוש עם אוטובוס מקשר יש לבדוק גם את שעת הרכבת בכל תקציר. חלופות שונות עשויות
להתחיל באותו אוטובוס ולהסתיים באותה שעה. שעת ההגעה אינה כוללת הליכה מהתחנה ליעד.

במכשיר יש לבדוק שדרוג מ־0.6.0 עם מועדפים, גלילה ברשימה ארוכה, כרטיסים בשני מצבי צבע,
הגדלת גופן, הרחבה וסגירה של מקטעי הליכה, שינוי המיון, עריכת מיקום והחלפת יום.
יש להשוות ללוח תקף, לבדוק הליכה בשטח ולהמשיך בתנאי הקבלה של הגרסה הנפרדת.

הבנייה העצמאית בריצה 50447490511 הושלמה והחתימה תואמת לגרסת 0.6.0. בדיקות
חבילת ההתקנה והרצת החיפוש החוזרת על הנתונים שחולצו ממנה מתועדות ב־TESTS.md.

## נקודת המשך 0.9.0

קוד חבילת הבדיקה 1d06299a. השינויים ב־transit בלבד. להמשיך בענף הנפרד.
בדיקת עדכון מתבצעת בלחיצה על ״לוח מתוכנן בלבד״. הגרסה משתמשת בנתוני משרד התחבורה
ומשאירה את מסד הנתונים הקודם להתאוששות. העדכון הידני עשוי לצרוך כ־150 מ״ב.
בדיקת חזרה עד חצות זמינה בכרטיס המורחב. הכפתור מציג את השעה המאוחרת מבין החלופות שנמצאו,
ולא מבטיח שזוהי הנסיעה האחרונה שקיימת בפועל.

בדקו על מכשיר התקנה מעל הגרסה הקודמת, מועדפים, עדכון אמיתי, נפילת רשת, ביטול וחזרה ללוח הקודם.
בדקו את הגרסה המלאה של ליווי הנסיעה, את תזכורות הירידה והייצוא ליומן, עם ובלי הרשאות.
הקוד תחת live נבדק בתרחישים סינתטיים בלבד. עדיין צריך לקבל גישה מספק הנתונים, לבדוק את תנאי
השימוש המסחרי, לאמת מיפוי נסיעות מתוארך ולהקים תיווך מאובטח לפני הפעלה. אין להכניס מפתח ליישום.
השלבים הנוספים כוללים הליכה מדויקת, נגישות ובדיקות שטח. טרם חובר היומן הראשי.

חבילת 0.9.0 נבנתה בהצלחה בריצה 50474654929. החתימה תואמת את 0.7 ו־0.8. אין הרשאת מיקום ברקע.
דוח הבדיקות המלא כולל את הבדיקות שנותרו לביצוע במכשיר. אין למזג לגרסה הראשית.

## 0.10.0: native Google Maps, GPS, route geometry

- The standalone preview stages `react-native-maps@1.18.0` and reads the Android Maps SDK key from the parent Expo app configuration (optional TRANSIT_ANDROID_MAPS_KEY for a separately restricted preview key). No new key is checked into transit. The preview identity is com.avi.personalboard.transitpreview and the prior test certificate SHA-1 is 5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25. Google Cloud must permit that identity and enable Maps SDK for Android; native tiles cannot be confirmed without a device/network and access to that project. Keep the primary app unchanged.
- Standard native Google map opens directly; fit route, full-screen, optional no-street native view, separate user fix, accuracy circle, route section colors and stop markers. Google Maps street rendering uses internet and the SDK; no Google Routes, Roads, Places or web-map billable APIs. System geocoder remains optional. Map viewport requests go to Google.
- GPS: foreground fine/coarse permissions, accept only recent accurate cached fixes, otherwise bounded balanced location watch escalates to high accuracy, with cancellation on editor change, 35 s deadline, permission/settings and weak-signal diagnostics; companion tracks only when started or GPS origin was previously chosen, no background tracking.
- Pinned feed geometry: 6,787 GTFS shape polylines linked by exact trip ID, simplified within ~5 m. Project ordered stop calls onto shape, trim to current leg, reject mismatches and draw those as dashed schematic lines. Train operator had no GTFS shapes in the supplied feed: inferred tracks from OSM, all 98 unique scheduled national railway adjacent station pairs routed, displayed dashed and labeled as inferred rather than official. 15,520 previously validated public walking connections with geometry; unknown connectors/terminal approaches shown separately and not asserted to be navigable. Existing planning is unchanged; exact walking navigation opens external Maps on demand.
- Native timetable refresh stores official GTFS trip geometry from the same verified ZIP, preserves rail/footpath geometry only for unchanged stop coordinates/codes and applicable previous walking pairs. Previous schedule remains fallback. Geometry data fixtures are tied to digest and checksummed; OSM-derived geometry © OpenStreetMap contributors, ODbL 1.0. Review distribution obligations before commercial launch.
- Still scheduled data only, not tracking vehicles. No Google Cloud policy/key verification or real Android GPS/map test possible in local workspace.

## 0.11.0: bounded location and street-to-stop planning
- Preview only. The previous fix timer started after permission, service and cache calls. New foreground fix uses the alarm's balanced one-shot, fresh cache in parallel and a separate Android LocationManager GPS/network request when needed. Permission wait 12 s, provider check 1.6 s, fixes 15 s in parallel, then nearby stop lookup 5 s. User can cancel, retry or place a pin. Old or coarse data is only a suggested center to verify. The companion also has a first-fix deadline. These are JS deadlines, subject to OS suspension.
- Address directory ships separately from timetable updates. Hebrew indexed search is local, both orders, and works without GPS permission. The phone geocoder is optional and sends the query to the device service only after the search button. Some areas inferred from nearest stop. Street anchors never masquerade as house numbers. Manual pin selection with a preview of three direction-appropriate nearby stops. No saved addresses or device locations in favorites.
- Door endpoints consider boarding vs alighting platforms up to 1 km, extending to 2 km in sparse areas. The existing router considers direct, transfer and rail service; additional three-bus search for missing options or long walk alternatives, with an opt-in expanded filter. Preserve alternatives with smaller endpoint walks and default to early arrival at the door for a new address or GPS origin. Where no path exists, show estimated minutes from air distance times 1.35 at the selected walking pace. Street and GPS links are estimates, never turn-by-turn directions. No new paid Maps API.
- Physical GPS and phone geocoder behavior still require an Android test. A cached pin, simulated fixes, a timetable and a routing fixture are not proof of device behavior. Maps configuration is unchanged from 0.10.

## גרסת ניסוי 0.12.0

- לפני בקשת הרשאה בודקים ישירות באנדרואיד אם כבר ניתנה גישה למיקום מדויק או משוער. בשני המצבים ממשיכים לאיתור. כשממתינים לאישור חדש, בדיקה חוזרת מזהה אישור גם אם התשובה מחלון ההרשאות אבדה.
- ״אבחון מיקום״ מופיע לצד שגיאת איתור ובתחתית המסך. הוא בודק את ההרשאה ואת מצב שירותי המיקום ומציג את שלבי הניסיון האחרון בזיכרון בלבד, ללא כתובת או קואורדינטות. פתיחת האבחון אינה מפעילה איתור.
- נדרשת בדיקת התקנה מעל 0.11.0 במכשיר אנדרואיד עם הרשאה קיימת, הפעלת ״המיקום שלי״ ואימות שנבחר מוצא נכון. אם האיתור נכשל, לבדוק את השלב האחרון באבחון לפני שינוי הגדרות. גרסת הניסוי נפרדת מהיישום הראשי.

## גרסת ניסוי 0.13.0

- בחירת ״המיקום שלי״ מפעילה זיהוי כתובת באמצעות שירות הכתובות של הטלפון. השירות עשוי להעביר נקודה ברשת. הבקשה מוגבלת לארבע שניות בממשק. החיפוש והמסלולים ממשיכים לפי הנקודה המקורית גם כשאין מענה.
- מספר בית מוצג רק אם נמסר בשדה מתאים ובדיוק מדווח עד 30 מטר או אחרי תיקון ידני. כל הכתובות משוערות. כשאין רחוב, ניתן להציג רחוב סמוך מהמאגר המקומי, יישוב או תחנה קרובה. אין הסקת מספר בית ממבנה סמוך.
- ״מפה ותיקון״ פותח את מפת Google עם סיכה והמחשת הדיוק. אפשר לחזור לנקודה המקורית. אישור נקודה ששונתה בוחר סיכה ידנית ומזהה את כתובתה, בלי להפעיל מעקב. ״תחנות ליד המוצא״ ו״תחנות ליד היעד״ מציגים עד שלוש תחנות מתאימות עם אומדן הליכה.
- נותרו בדיקות במכשיר אמיתי עם שירות כתובות זמין ובלעדיו, תצוגת מפה, דיוק כתובת ועדכון מעל גרסה 0.12.0. אין חיבור ליישום הראשי.

## גרסת ניסוי 0.18.0

- עריכת מוצא או יעד מציגה את שדה החיפוש בראש המסך. שאר הרכיבים מוסתרים אך נשארים פעילים, ולכן ביטול לא מאבד בחירה. כשהמקלדת פתוחה נוסף מרווח גלילה בגובהה, גם בטלפון שאינו מקטין את החלון.
- זמן אמת מגיע מ־curlbus.app, שירות התנדבותי שמעביר את נתוני SIRI של משרד התחבורה. אבי אישר את הדרך הזו ב־22.12.2026. אין התחייבות לזמינות. נשלחים מספרי תחנות בלבד, בלי מיקום או כתובת. הקוד ב־src/Live.ts וב־src/useLive.ts.
- עד 4 בקשות בעשר שניות ועד 12 תחנות בבקשה, פעם בדקה ורק כשהמסך פתוח. אחרי סירוב יש המתנה הולכת וגדלה. בכל כשל מוצגות שעות הלוח יחד עם סיבת הכשל.
- נסיעה מזוהה לפי מזהה הקו בלוח ושעת היציאה המתוכננת מתחנת המוצא, בהפרש של עד שתי דקות. מזהה הנסיעה עצמו אינו בשימוש. דיווח בן יותר מחמש דקות אינו מוצג.
- לוח התחנה כולל גם אוטובוס מאחר שכבר ירד מהלוח. תכנון המסלול עדיין מחפש לפי הלוח בלבד, מציג זמן אמת לעלייה בשעה הקרובה, ואינו מחשב מחדש החלפות לפי איחור.
- **פתוח:** curlbus.app החזיר 403 לסביבת הפיתוח, ולכן התשובה האמיתית לא נבדקה. המבנה נלקח מקוד המקור של השירות ומדוגמה שנשמרה בפרויקט israel-transit. יש לבדוק בטלפון, ואם מופיעה "שגיאה 403" לבחור מקור אחר.

## גרסת ניסוי 0.19.0

- curlbus.app החזיר 403 גם בטלפון של אבי, ולכן הוסר לגמרי. אבי אישר ב־22.12.2026 לעבור לתמונת המצב של הסדנא לידע ציבורי (open-bus-siri-requester.hasadna.org.il).
- השירות מפרסם פעם בדקה קובץ ארצי עם מיקום כל האוטובוסים הפעילים (כ־220 KB, כ־13 MB לשעת שימוש), בלי שעות הגעה. LiveFeed.java מוריד, פורס ומסנן, LiveBuses.java הוא הגשר, ו־src/Live.ts מחשב את האומדן. לא נשלחים מיקום, תחנה או חיפוש. אין התחייבות לזמינות.
- האומדן: המיקום בין שתי תחנות נותן את השעה המתוכננת באותה נקודה, ההפרש מזמן הדיווח הוא האיחור, והוא נוסף לשעה המתוכננת בתחנה. איחור מאריך את שאר הדרך עד פי 1.3. אוטובוס שעוד לא יצא מתחנת המוצא נשאר לפי הלוח. דיווח בן יותר מ־7 דקות אינו בשימוש. רכבת ישראל נשארת לפי הלוח.
- נסיעה מזוהה לפי מזהה הקו ושעת היציאה מהמוצא, עד שתי דקות הפרש. אוטובוס שכבר עבר יורד מלוח התחנה. אין במקור מידע על ביטולים.
- כרטיס אחד לכל מסלול (אותם קווים ואותן תחנות), עם "יוצא בעוד X דק׳, HH:MM, HH:MM מתחנת…". ירוק הוא זמן אמת. בפתיחת הכרטיס אפשר לבחור מועד אחר. אין מחיר, כי אין נתוני תעריף.
- תכנון המסלול עדיין מחפש לפי הלוח, ואינו מחשב מחדש החלפות לפי איחור.

## גרסת ניסוי 0.20.0

- אבי בחר ב־22.12.2026 את שני חלקי ההצעה יחד: סדר תוצאות ועדכון לוח, וזמן אמת בליווי ובתזכורות.
- ברירת המחדל היא "המומלץ ביותר" (effort ב־queries.ts): שעת הגעה, ועוד 0.3 מהמשך, 6 דק׳ להחלפה וחצי מזמן ההליכה. worthwhile מסתיר מסלול שיש אחר שיוצא לא לפניו, מגיע לא אחריו, בלי יותר החלפות ובלי יותר מ־5 דק׳ הליכה נוספות. "הצגת כל המסלולים" מחזיר אותם.
- עדכון לוח לבד: כשהלוח בן שבוע או מסתיים בתוך שבוע, רק ברשת ללא הגבלה, רק כשהאפליקציה פתוחה, ופעם ביום לאחר כישלון. הלוח מופעל בפתיחה הבאה. יש מתג בכרטיס הלוח.
- תזכורות: בנסיעה שיוצאת בתוך שעתיים, TripService (שירות חזית מסוג dataSync) עוקב כל 20 שניות אחרי TripWatch, ומציג התראה קבועה עד סוף הנסיעה. הוא מתריע 10 דק׳ לפני, ביציאה, לקראת ירידה וכשהחלפה בסכנה. TripAlarm הוא גיבוי אם הטלפון עצר את השירות. נסיעה רחוקה יותר, או כישלון בהפעלה, נשארים בתזכורות לפי הלוח.
- TripWatch.estimate חייב להישאר זהה ל־estimate ב־src/Live.ts. TripWatchCheck בודק את אותם מקרים.
- מסך הליווי: מיקום האוטובוס על המפה, כמה תחנות נותרו, ואזהרה כשהחלפה לא תסתדר.
- אין עדיין חישוב מסלול מחדש אוטומטי. זמן אמת אינו משנה את סדר התוצאות.
