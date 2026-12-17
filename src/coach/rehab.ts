// 🩹 Rehab by injury (1.50.0): common physiotherapy programs, each in 3 stages, written from standard
// conservative-care protocols (e.g. JOSPT clinical practice guidelines, NHS / Mayo Clinic patient exercise sheets).
// Not a diagnosis and not a substitute for a physiotherapist – the screen says so.
// Exercises are either from the camera catalogue (catalog.ts – counted / timed by the camera) or "guided"
// (wrist, fingers, feet, small movements the camera can't see) – those get a clock and a voice only.

import { CATALOG } from './catalog';
import { howTo } from './howto';

export interface GuidedEx {
  he: string;
  en: string;
  how: string;
  eq?: string;
}

/** exercises with no camera: the clock and the voice guide them */
export const GUIDED: Record<string, GuidedEx> = {
  // ---------------------------------------------------------------- elbow, wrist, hand
  wrist_ext_iso: {
    he: 'לחיצה סטטית ליישור שורש כף היד',
    en: 'Isometric wrist extension',
    how: 'תנוחה: יושבים, האמה על שולחן, כף היד למטה ומחוץ לשולחן.\nתנועה: היד השנייה לוחצת על גב כף היד כלפי מטה, ואתה מתנגד בלי לזוז. בערך 70% מהכוח.\nלמה זה טוב: מרגיע את הכאב בגיד עוד לפני שמתחילים לזוז. כאב קל מותר, כאב חד – פחות כוח.',
  },
  wrist_flex_iso: {
    he: 'לחיצה סטטית לכיפוף שורש כף היד',
    en: 'Isometric wrist flexion',
    how: 'תנוחה: יושבים, האמה על שולחן, כף היד למעלה ומחוץ לשולחן.\nתנועה: היד השנייה לוחצת על כף היד כלפי מטה, ואתה מתנגד בלי לזוז. בערך 70% מהכוח.\nכאב קל מותר, כאב חד – פחות כוח.',
  },
  wrist_ext_ecc: {
    he: 'הורדה איטית – יישור שורש כף היד',
    en: 'Eccentric wrist extension',
    eq: 'משקולת 0.5–2 ק"ג או בקבוק מים',
    how: 'תנוחה: האמה על שולחן או על הירך, כף היד למטה, משקולת קלה ביד.\nתנועה: היד השנייה עוזרת להרים את כף היד למעלה. עוזבים את העזרה ומורידים לאט – 4 שניות.\nחשוב: כאב עד 3–4 מתוך 10 מותר. אם למחרת כואב יותר – להוריד משקל.',
  },
  wrist_flex_ecc: {
    he: 'הורדה איטית – כיפוף שורש כף היד',
    en: 'Eccentric wrist flexion',
    eq: 'משקולת 0.5–2 ק"ג או בקבוק מים',
    how: 'תנוחה: האמה על שולחן או על הירך, כף היד למעלה, משקולת קלה ביד.\nתנועה: היד השנייה עוזרת להרים (לכופף) את כף היד. עוזבים את העזרה ומורידים לאט – 4 שניות.\nחשוב: כאב עד 3–4 מתוך 10 מותר.',
  },
  tyler_twist: {
    he: 'טוויסט עם מוט גמיש (טיילר טוויסט)',
    en: 'Tyler twist FlexBar',
    eq: 'מוט גומי גמיש (FlexBar)',
    how: 'ציוד: מוט גומי גמיש (FlexBar) – נמכר בחנויות ספורט ופיזיותרפיה. אפשר גם מגבת מגולגלת, בעדינות.\nתנועה (ליד הכואבת): היד הכואבת מחזיקה את המוט למטה עם שורש כף יד כפוף לאחור. היד השנייה תופסת את הקצה העליון ומסובבת אותו. מיישרים ידיים קדימה, ומשחררים לאט את היד הכואבת – 4 שניות.\nזה התרגיל הכי מוכר לטניס אלבו.',
  },
  reverse_tyler: {
    he: 'טוויסט הפוך עם מוט גמיש',
    en: 'Reverse Tyler twist FlexBar',
    eq: 'מוט גומי גמיש (FlexBar)',
    how: 'כמו הטיילר טוויסט אבל בכיוון ההפוך – מתאים למרפק גולף (הצד הפנימי).\nהיד הכואבת מחזיקה את המוט למטה, כף היד כפופה קדימה. היד השנייה מסובבת את הקצה העליון, מיישרים ידיים קדימה, ומשחררים לאט את היד הכואבת – 4 שניות.',
  },
  forearm_rot: {
    he: 'סיבוב אמה עם פטיש',
    en: 'Forearm supination pronation hammer',
    eq: 'פטיש או משקולת שאוחזים בקצה',
    how: 'תנוחה: האמה על שולחן, מרפק בזווית ישרה, אוחזים פטיש כשהראש שלו מצביע לתקרה.\nתנועה: מסובבים לאט את כף היד עד שהפטיש לצד, חוזרים למעלה, ואז לצד השני.\nקל יותר: אוחזים קרוב לראש הפטיש. קשה יותר: רחוק ממנו.',
  },
  radial_dev: {
    he: 'הרמת פטיש קדימה (סטייה רדיאלית)',
    en: 'Hammer radial deviation',
    eq: 'פטיש או משקולת שאוחזים בקצה',
    how: 'תנוחה: עומדים, היד לצד הגוף, אוחזים פטיש כשהראש שלו קדימה.\nתנועה: מרימים את ראש הפטיש למעלה רק משורש כף היד (המרפק והזרוע לא זזים), ומורידים לאט.',
  },
  grip_squeeze: {
    he: 'לחיצת כדור',
    en: 'Grip ball squeeze',
    eq: 'כדור ספוג או גרב מגולגל',
    how: 'תנוחה: יושבים, האמה נחה על שולחן, כדור רך ביד.\nתנועה: לוחצים את הכדור, מחזיקים 5 שניות ומשחררים לאט.\nבטניס אלבו: לחיצה בינונית, לא עד הסוף, אם זה מכאיב.',
  },
  finger_ext_band: {
    he: 'פתיחת אצבעות נגד גומייה',
    en: 'Finger extension rubber band',
    eq: 'גומייה קטנה (גומיית כסף)',
    how: 'תנוחה: גומייה סביב כל האצבעות והאגודל, קרוב לקצות האצבעות.\nתנועה: פותחים את האצבעות לרווחה נגד הגומייה וסוגרים לאט.\nמחזק את השרירים שפותחים את היד – חשוב לאיזון האחיזה.',
  },
  wrist_ext_stretch: {
    he: 'מתיחת מיישרי שורש כף היד',
    en: 'Wrist extensor stretch',
    how: 'תנוחה: יד ישרה קדימה, כף היד למטה.\nתנועה: היד השנייה מכופפת בעדינות את כף היד כלפי מטה ואליך, עד מתיחה בצד החיצוני של האמה. 30 שניות.\nמתיחה – לא כאב.',
  },
  wrist_flex_stretch: {
    he: 'מתיחת מכופפי שורש כף היד',
    en: 'Wrist flexor stretch',
    how: 'תנוחה: יד ישרה קדימה, כף היד למעלה.\nתנועה: היד השנייה מושכת בעדינות את האצבעות כלפי מטה ואליך, עד מתיחה בצד הפנימי של האמה. 30 שניות.\nמתיחה – לא כאב ולא נימול.',
  },
  wrist_rom: {
    he: 'תנועות שורש כף היד',
    en: 'Wrist range of motion',
    how: 'תנוחה: האמה על שולחן, כף היד מחוץ לשולחן.\nתנועה: מכופפים למעלה ולמטה, אחר כך לצדדים, ואז מעגלים – לאט, בטווח שנוח.\nלמה זה טוב: שומר על התנועה ומזרים דם.',
  },
  median_glide: {
    he: 'החלקת העצב המדיאני',
    en: 'Median nerve glide',
    how: 'ששה מצבים, כל אחד 3–5 שניות:\n1. אגרוף מול הכתף, מרפק כפוף.\n2. פותחים את האצבעות, אגודל צמוד.\n3. מיישרים את שורש כף היד לאחור.\n4. מרחיקים את האגודל.\n5. מסובבים את האמה כך שכף היד פונה החוצה.\n6. היד השנייה מותחת בעדינות את האגודל.\nחשוב: עקצוץ קל שעובר מיד – בסדר. נימול שנשאר – לעשות פחות.',
  },
  tendon_glides: {
    he: 'החלקת גידי האצבעות',
    en: 'Tendon gliding exercises',
    how: 'חמישה מצבים, 5 שניות בכל אחד:\n1. יד ישרה, אצבעות ישרות.\n2. "קרס" – מכופפים רק את שני המפרקים העליונים.\n3. אגרוף מלא.\n4. "שולחן" – אצבעות ישרות בזווית ישרה לכף היד.\n5. "אגרוף ישר" – קצות האצבעות נוגעים בבסיס כף היד.\nטוב לתעלה קרפלית ולנוקשות באצבעות.',
  },
  // ---------------------------------------------------------------- shoulder
  scap_squeeze: {
    he: 'קירוב שכמות',
    en: 'Scapular squeeze',
    how: 'תנוחה: יושבים או עומדים זקוף, ידיים לצד הגוף.\nתנועה: מקרבים את השכמות זו לזו ומטה (כאילו מכניסים אותן לכיסים האחוריים), מחזיקים 5 שניות ומשחררים.\nטעות נפוצה: להרים כתפיים לאוזניים.',
  },
  iso_er: {
    he: 'סיבוב חיצוני סטטי מול קיר',
    en: 'Isometric shoulder external rotation',
    how: 'תנוחה: עומדים כשהצד של היד הכואבת ליד משקוף או קיר, מרפק צמוד לגוף בזווית ישרה, גב כף היד נוגע בקיר.\nתנועה: לוחצים את גב כף היד החוצה אל הקיר בלי לזוז, כ-50% מהכוח, 10 שניות ומשחררים.\nבלי כאב חד.',
  },
  iso_abd: {
    he: 'הרחקה סטטית מול קיר',
    en: 'Isometric shoulder abduction',
    how: 'תנוחה: עומדים עם הצד לקיר, מרפק כפוף וצמוד לגוף, הצד החיצוני של המרפק נוגע בקיר.\nתנועה: לוחצים את המרפק החוצה אל הקיר בלי לזוז, כ-50% מהכוח, 10 שניות ומשחררים.',
  },
  side_lying_er: {
    he: 'סיבוב חיצוני בשכיבה על הצד',
    en: 'Side-lying external rotation',
    eq: 'משקולת קלה (0.5–2 ק"ג)',
    how: 'תנוחה: שוכבים על הצד הבריא, מגבת מגולגלת בין המרפק לגוף, מרפק בזווית ישרה, משקולת קלה ביד העליונה.\nתנועה: מרימים את כף היד כלפי התקרה כשהמרפק צמוד, ומורידים לאט.\nמחזק את השרוול המסובב.',
  },
  towel_ir_stretch: {
    he: 'מתיחת מגבת מאחורי הגב',
    en: 'Towel internal rotation stretch',
    eq: 'מגבת',
    how: 'תנוחה: מגבת מאחורי הגב – היד הבריאה מחזיקה למעלה מעל הכתף, היד הכואבת למטה מאחורי הגב.\nתנועה: היד העליונה מושכת את המגבת למעלה, כך שהיד הכואבת עולה לאורך הגב. 30 שניות.\nבעדינות – מתיחה, לא כאב.',
  },
  er_stretch_door: {
    he: 'מתיחת סיבוב חיצוני בפתח דלת',
    en: 'Doorway external rotation stretch',
    how: 'תנוחה: עומדים בפתח דלת, מרפק כפוף בזווית ישרה וצמוד לגוף, כף היד על המשקוף.\nתנועה: מסובבים לאט את הגוף הרחק מהיד, עד מתיחה בחזית הכתף. 30 שניות.\nמתאים במיוחד לכתף קפואה.',
  },
  // ---------------------------------------------------------------- neck
  neck_rom: {
    he: 'תנועות צוואר',
    en: 'Neck range of motion',
    how: 'תנוחה: יושבים זקוף.\nתנועה: לאט ובטווח שנוח – מסובבים את הראש ימינה ושמאלה, מטים אוזן לכתף לכל צד, ומורידים סנטר לחזה וחוזרים.\nבלי סחרחורת ובלי כאב חד.',
  },
  levator_stretch: {
    he: 'מתיחת מרים השכמה',
    en: 'Levator scapulae stretch',
    how: 'תנוחה: יושבים, היד של הצד הנמתח אוחזת בשולי הכיסא.\nתנועה: מסובבים את הראש כ-45 מעלות לצד השני ומורידים את האף לכיוון בית השחי. היד השנייה מוסיפה לחץ עדין על העורף. 30 שניות.',
  },
  neck_iso: {
    he: 'לחיצות סטטיות לצוואר',
    en: 'Neck isometrics',
    how: 'תנוחה: יושבים זקוף.\nתנועה: כף יד על המצח – דוחפים את הראש קדימה אל היד בלי לזוז, 5 שניות. אחר כך יד מאחורי הראש, ואז על כל צד. כ-30% מהכוח.\nמחזק את הצוואר בלי להזיז אותו.',
  },
  chin_tuck_lift: {
    he: 'הכנסת סנטר והרמת ראש בשכיבה',
    en: 'Deep neck flexor chin tuck head lift',
    how: 'תנוחה: שוכבים על הגב, ברכיים כפופות.\nתנועה: מכניסים סנטר (כמו "סנטר כפול") ומרימים את הראש 2 ס"מ מהרצפה, מחזיקים 10 שניות ומורידים.\nטעות נפוצה: לדחוף את הסנטר קדימה במקום להכניס.',
  },
  // ---------------------------------------------------------------- back, hip
  hip_hinge_dowel: {
    he: 'כפיפה מהירך עם מקל על הגב',
    en: 'Hip hinge with dowel',
    eq: 'מקל מטאטא',
    how: 'תנוחה: מקל לאורך הגב – נוגע בראש, בין השכמות ובעצם הזנב. ברכיים מעט כפופות.\nתנועה: דוחפים את הישבן אחורה ומתכופפים מהירך, כשהמקל לא מתנתק משלוש הנקודות. חוזרים לעמידה.\nלמה זה טוב: לומדים להרים דברים בלי לעגל את הגב.',
  },
  monster_walk: {
    he: 'הליכה צידית עם גומייה',
    en: 'Lateral band walk',
    eq: 'גומייה קטנה (מיני בנד)',
    how: 'תנוחה: גומייה סביב הקרסוליים או מעל הברכיים, ברכיים מעט כפופות, גב ישר.\nתנועה: צעדים קטנים לצד, 10 צעדים לכל כיוון, בלי לתת לברכיים ליפול פנימה.\nמחזק את הישבן הצידי – חשוב לברך ולירך.',
  },
  hip_hike: {
    he: 'הרמת אגן ממדרגה',
    en: 'Hip hike',
    eq: 'מדרגה',
    how: 'תנוחה: עומדים על רגל אחת על מדרגה, הרגל השנייה תלויה בצד.\nתנועה: מורידים את האגן של הרגל התלויה למטה, ואז מרימים אותו מעל הגובה הישר – רק מהירך של רגל העמידה. הברך ישרה.',
  },
  ham_set: {
    he: 'כיווץ סטטי של הירך האחורית',
    en: 'Hamstring set isometric',
    how: 'תנוחה: שוכבים או יושבים, ברך כפופה מעט, עקב על הרצפה.\nתנועה: דוחפים את העקב לרצפה ומושכים אותו אליך בלי לזוז, מרגישים את השריר שמאחורי הירך מתכווץ. 10 שניות ומשחררים.\nבלי כאב חד.',
  },
  decline_squat: {
    he: 'סקוואט על משטח משופע',
    en: 'Decline squat patellar tendon',
    eq: 'קרש משופע או ספרים מתחת לעקבים',
    how: 'תנוחה: עומדים על משטח משופע (העקבים גבוהים מהבהונות), רגל אחת או שתיים.\nתנועה: יורדים לאט (3 שניות) עד ברכיים בזווית של כ-60 מעלות, ועולים.\nלמה זה טוב: מעמיס בעיקר את גיד הפיקה – התרגיל הקלאסי ל"ברך קופץ".',
  },
  // ---------------------------------------------------------------- ankle, foot
  ankle_alphabet: {
    he: 'אלף-בית עם הקרסול',
    en: 'Ankle alphabet',
    how: 'תנוחה: יושבים, הרגל באוויר או על כרית.\nתנועה: "כותבים" עם הבוהן הגדולה את אותיות הא-ב באוויר, אות אחר אות, רק מהקרסול.\nלמה זה טוב: מחזיר תנועה אחרי נקע.',
  },
  ankle_band_ev: {
    he: 'הרחקת כף רגל נגד גומייה',
    en: 'Band ankle eversion',
    eq: 'גומייה',
    how: 'תנוחה: יושבים, רגל ישרה, גומייה סביב כף הרגל וקשורה לצד הפנימי (או לרגל השנייה).\nתנועה: מסובבים את כף הרגל החוצה נגד הגומייה וחוזרים לאט. רק הקרסול זז.\nהחשוב ביותר אחרי נקע רגיל.',
  },
  ankle_band_inv: {
    he: 'קירוב כף רגל נגד גומייה',
    en: 'Band ankle inversion',
    eq: 'גומייה',
    how: 'תנוחה: יושבים, גומייה קשורה לצד החיצוני של כף הרגל.\nתנועה: מסובבים את כף הרגל פנימה נגד הגומייה וחוזרים לאט.',
  },
  ankle_band_df: {
    he: 'משיכת כף רגל למעלה נגד גומייה',
    en: 'Band ankle dorsiflexion',
    eq: 'גומייה',
    how: 'תנוחה: יושבים, רגל ישרה, גומייה קשורה מולך סביב גב כף הרגל.\nתנועה: מושכים את קצות האצבעות אליך נגד הגומייה וחוזרים לאט.',
  },
  ankle_band_pf: {
    he: 'דחיפת כף רגל למטה נגד גומייה',
    en: 'Band ankle plantarflexion',
    eq: 'גומייה',
    how: 'תנוחה: יושבים, רגל ישרה, גומייה סביב כף הרגל והקצוות בידיים.\nתנועה: דוחפים את כף הרגל למטה (כמו לחיצה על דוושה) וחוזרים לאט.',
  },
  towel_scrunch: {
    he: 'קיפול מגבת עם האצבעות',
    en: 'Towel scrunches',
    eq: 'מגבת',
    how: 'תנוחה: יושבים, כף רגל יחפה על מגבת פרושה על הרצפה.\nתנועה: מקפלים את המגבת אליך רק עם אצבעות הרגל, עד הסוף, ופורשים שוב.\nמחזק את השרירים הקטנים של כף הרגל.',
  },
  balance_eyes_closed: {
    he: 'עמידה על רגל אחת בעיניים עצומות',
    en: 'Single-leg balance eyes closed',
    how: 'תנוחה: ליד קיר או שיש, למקרה שצריך להיתפס.\nתנועה: עומדים על הרגל הפגועה, עוצמים עיניים ומחזיקים.\nלמה זה טוב: מחזיר את "תחושת המקום" של הקרסול ומונע נקע חוזר.',
  },
  calf_iso: {
    he: 'החזקה סטטית על בהונות',
    en: 'Isometric calf raise hold',
    how: 'תנוחה: עומדים ליד קיר, ידיים עליו לאיזון.\nתנועה: עולים לחצי גובה על הבהונות ומחזיקים 30–45 שניות. מתחילים בשתי רגליים ועוברים לרגל אחת.\nלמה זה טוב: מרגיע כאב בגיד אכילס.',
  },
  plantar_stretch: {
    he: 'מתיחת כף הרגל (בהונות לאחור)',
    en: 'Plantar fascia stretch',
    how: 'תנוחה: יושבים, רגל על רגל.\nתנועה: מושכים את אצבעות הרגל לאחור אליך עד מתיחה בכף הרגל ובקשת. 30 שניות.\nהכי חשוב: לעשות בבוקר לפני הצעדים הראשונים.',
  },
  foot_roll: {
    he: 'גלגול כף הרגל על כדור או בקבוק',
    en: 'Plantar fascia roll',
    eq: 'כדור טניס או בקבוק מים קפוא',
    how: 'תנוחה: יושבים, כף רגל יחפה על כדור טניס או בקבוק מים קפוא.\nתנועה: מגלגלים קדימה ואחורה מהעקב עד הבהונות, בלחץ נעים. שתי דקות.',
  },
  soleus_stretch: {
    he: 'מתיחת סולאוס (ברך כפופה)',
    en: 'Soleus stretch bent knee',
    how: 'תנוחה: ידיים על הקיר, הרגל הנמתחת מאחור, העקב על הרצפה.\nתנועה: מכופפים את הברך האחורית (העקב נשאר על הרצפה) עד מתיחה נמוך בשוק. 30 שניות.',
  },
  short_foot: {
    he: 'כף רגל קצרה (הרמת הקשת)',
    en: 'Short foot exercise',
    how: 'תנוחה: יושבים או עומדים, כף רגל יחפה על הרצפה.\nתנועה: מקרבים את כרית כף הרגל אל העקב בלי לכופף את האצבעות – הקשת מתרוממת. מחזיקים 5 שניות.',
  },
  heel_raise_towel: {
    he: 'הרמות עקב עם מגבת מתחת לבהונות',
    en: 'High-load heel raise towel',
    eq: 'מגבת מגולגלת, מדרגה',
    how: 'תנוחה: עומדים על רגל אחת, מגבת מגולגלת מתחת לאצבעות (כך שהן מורמות), יד על הקיר.\nתנועה: עולים על הבהונות 3 שניות, מחזיקים 2 שניות למעלה, יורדים 3 שניות.\nזה החיזוק המומלץ לדורבן (פלנטר פאשייטיס).',
  },
  hop_single: {
    he: 'קפיצות קטנות על רגל אחת',
    en: 'Single-leg pogo hops',
    how: 'תנוחה: עומדים על הרגל הפגועה ליד קיר.\nתנועה: קפיצות קטנות וקלילות במקום, על כרית כף הרגל, 20–30 שניות.\nרק בשלב האחרון, כשהליכה ועמידה על רגל אחת לגמרי בלי כאב.',
  },
};

export interface RehabItem {
  ex: string;
  sets: number;
  reps?: number;
  sec?: number; // a hold of this many seconds
  hold?: number; // reps with a hold of this many seconds each
  tempo?: number; // seconds per rep (default 3)
  each?: boolean; // each side / leg
  note?: string;
}
export interface RehabStage {
  name: string;
  when: string;
  items: RehabItem[];
}
export interface Injury {
  id: string;
  he: string;
  area: string;
  icon: string;
  about: string;
  tips: string;
  doctor: string;
  stages: [RehabStage, RehabStage, RehabStage];
}

export const AREAS = ['מרפק ויד', 'כתף', 'צוואר וגב', 'ירך וברך', 'קרסול וכף רגל'] as const;

const R = (ex: string, sets: number, reps: number, o: Partial<RehabItem> = {}): RehabItem => ({ ex, sets, reps, ...o });
const T = (ex: string, sets: number, sec: number, o: Partial<RehabItem> = {}): RehabItem => ({ ex, sets, sec, ...o });

const S1 = 'כשכואב גם ביום-יום, בימים הראשונים';
const S2 = 'כשהכאב בתרגילי שלב 1 הוא עד 3 מתוך 10 ונרגע עד למחרת';
const S3 = 'כששלב 2 קל, והכאב ביום-יום כמעט נעלם';

export const INJURIES: Injury[] = [
  // ================================================================ elbow & hand
  {
    id: 'tennis_elbow',
    he: 'טניס אלבו',
    area: 'מרפק ויד',
    icon: '🎾',
    about: 'כאב בצד החיצוני של המרפק – עומס על הגיד שמיישר את שורש כף היד. כואב בהרמת דברים, לחיצת יד, פתיחת צנצנת ועבודה ממושכת עם עכבר. ברוב המקרים משתפר תוך כמה שבועות עד חודשים עם תרגול נכון.',
    tips: 'להרים דברים כשכף היד כלפי מעלה, להפחית אחיזה חזקה ממושכת, הפסקות בעבודה עם עכבר. רצועה לאמה (מתחת למרפק) יכולה להקל.',
    doctor: 'נפיחות גדולה או חום במרפק, חוסר יכולת ליישר או לכופף, נימול שלא עובר, כאב אחרי נפילה – או כשאין שיפור אחרי 6–8 שבועות.',
    stages: [
      {
        name: 'הרגעה',
        when: S1,
        items: [
          T('wrist_ext_iso', 5, 45, { note: 'בערך 70% מהכוח' }),
          R('grip_squeeze', 2, 10, { hold: 5, note: 'לחיצה בינונית' }),
          R('wrist_rom', 2, 10),
          T('wrist_ext_stretch', 3, 30),
        ],
      },
      {
        name: 'חיזוק',
        when: S2,
        items: [
          R('wrist_ext_ecc', 3, 15, { tempo: 5, note: 'הורדה של 4 שניות' }),
          R('tyler_twist', 3, 15, { tempo: 5 }),
          R('forearm_rot', 3, 15),
          R('radial_dev', 3, 15),
          T('wrist_ext_stretch', 3, 30),
        ],
      },
      {
        name: 'חזרה לפעילות',
        when: S3,
        items: [
          R('wrist_rev', 3, 12, { note: 'למעלה ולמטה, משקל מעט כבד יותר' }),
          R('wrist_ext_ecc', 3, 15, { tempo: 5 }),
          R('finger_ext_band', 3, 20),
          R('ext_rot_band', 3, 15),
          R('row_band', 3, 12),
          R('grip_squeeze', 3, 10, { hold: 5 }),
        ],
      },
    ],
  },
  {
    id: 'golfer_elbow',
    he: 'מרפק גולף',
    area: 'מרפק ויד',
    icon: '⛳',
    about: 'כאב בצד הפנימי של המרפק – עומס על הגיד שמכופף את שורש כף היד. כואב באחיזה, בהרמה ובסיבוב היד.',
    tips: 'להפחית אחיזה חזקה ממושכת ומשיכות כבדות. בהרמת משקולות – לא לסגור את האחיזה עד הסוף בכאב.',
    doctor: 'נימול או חולשה בזרת ובקמיצה (העצב האולנרי עובר שם), נפיחות, כאב אחרי נפילה – או כשאין שיפור אחרי 6–8 שבועות.',
    stages: [
      {
        name: 'הרגעה',
        when: S1,
        items: [T('wrist_flex_iso', 5, 45, { note: 'בערך 70% מהכוח' }), R('grip_squeeze', 2, 10, { hold: 5 }), R('wrist_rom', 2, 10), T('wrist_flex_stretch', 3, 30)],
      },
      {
        name: 'חיזוק',
        when: S2,
        items: [R('wrist_flex_ecc', 3, 15, { tempo: 5, note: 'הורדה של 4 שניות' }), R('reverse_tyler', 3, 15, { tempo: 5 }), R('forearm_rot', 3, 15), T('wrist_flex_stretch', 3, 30)],
      },
      {
        name: 'חזרה לפעילות',
        when: S3,
        items: [R('wrist_curl', 3, 12), R('wrist_flex_ecc', 3, 15, { tempo: 5 }), R('finger_ext_band', 3, 20), R('row_band', 3, 12), R('grip_squeeze', 3, 10, { hold: 5 })],
      },
    ],
  },
  {
    id: 'wrist',
    he: 'שורש כף היד ותעלה קרפלית',
    area: 'מרפק ויד',
    icon: '✋',
    about: 'כאב או נוקשות בשורש כף היד, ובתעלה הקרפלית גם נימול באגודל, באצבע המורה ובאמה – לרוב בלילה או אחרי עבודה ממושכת.',
    tips: 'שורש כף היד ישר בזמן הקלדה ושינה (פיזיותרפיסט או רופא עשויים להמליץ על סד לילה), הפסקות קצרות כל חצי שעה.',
    doctor: 'נימול קבוע שלא עובר, חולשה או אובדן שרירים בבסיס האגודל, דברים נופלים מהיד – או כאב אחרי נפילה (חשש לשבר).',
    stages: [
      {
        name: 'תנועה עדינה',
        when: S1,
        items: [R('tendon_glides', 2, 5, { hold: 5, note: 'כל המצבים = חזרה אחת' }), R('median_glide', 2, 5, { hold: 4 }), R('wrist_rom', 2, 10), T('wrist_flex_stretch', 3, 30), T('wrist_ext_stretch', 3, 30)],
      },
      {
        name: 'חיזוק קל',
        when: S2,
        items: [R('grip_squeeze', 3, 10, { hold: 5 }), R('finger_ext_band', 3, 15), R('wrist_curl', 2, 15, { note: 'משקל קל מאוד' }), R('wrist_rev', 2, 15, { note: 'משקל קל מאוד' }), R('forearm_rot', 2, 15)],
      },
      {
        name: 'חזרה לפעילות',
        when: S3,
        items: [R('wrist_curl', 3, 12), R('wrist_rev', 3, 12), R('radial_dev', 3, 12), R('forearm_rot', 3, 15), R('pushup_wall', 3, 10, { note: 'רק אם אין כאב בשורש כף היד' })],
      },
    ],
  },
  // ================================================================ shoulder
  {
    id: 'shoulder_cuff',
    he: 'כתף – צביטה ושרוול מסובב',
    area: 'כתף',
    icon: '🦾',
    about: 'כאב בכתף בהרמת היד (בעיקר בין גובה הכתף למעלה), בשכיבה על הצד ובהושטת יד לאחור. לרוב עומס או דלקת בגידי השרוול המסובב.',
    tips: 'להימנע זמנית מעבודה ממושכת עם ידיים מעל הראש, לא לשכב על הכתף הכואבת, לשבת זקוף (גב כפוף "סוגר" את הכתף).',
    doctor: 'אי אפשר להרים את היד בכלל אחרי נפילה או משיכה חזקה (חשש לקרע), כאב לילה חזק שלא משתפר, נימול ביד, או כאב בכתף שמאל עם קוצר נשימה – מיד למיון.',
    stages: [
      {
        name: 'הרגעה ותנועה',
        when: S1,
        items: [T('pendulum', 3, 45), R('scap_squeeze', 2, 10, { hold: 5 }), R('iso_er', 1, 5, { hold: 10 }), R('iso_abd', 1, 5, { hold: 10 }), R('wall_walk', 2, 8), T('stretch_shoulder', 3, 30, { note: 'עדין' })],
      },
      {
        name: 'חיזוק',
        when: S2,
        items: [R('ext_rot_band', 3, 15), R('int_rot_band', 3, 15), R('side_lying_er', 3, 15), R('row_band', 3, 12), R('shoulder_abd_rom', 2, 10, { note: 'רק בטווח בלי כאב' }), R('wall_slide', 2, 10)],
      },
      {
        name: 'חזרה לפעילות',
        when: S3,
        items: [R('y_raise', 3, 12, { note: 'משקל קל' }), R('ytw', 2, 8), R('face_pull', 3, 15), R('ext_rot_band', 3, 15), R('pushup_wall', 3, 12), T('sleeper', 3, 30, { note: 'עדין' })],
      },
    ],
  },
  {
    id: 'frozen_shoulder',
    he: 'כתף קפואה',
    area: 'כתף',
    icon: '🧊',
    about: 'הכתף נעשית נוקשה וכואבת ומאבדת תנועה לכל הכיוונים, בלי פציעה ברורה. עוברת שלבים לאורך חודשים: כואבת, קפואה, ומשתחררת. מתאים יותר אחרי גיל 40 ובסוכרת.',
    tips: 'בשלב הכואב – תנועה עדינה בלבד, לא "לפרוץ" דרך הכאב. חום לפני התרגילים עוזר. התקדמות איטית היא הדבר הרגיל.',
    doctor: 'כדי לאבחן נכון (צריך לשלול מצבים אחרים), כאב לילה קשה מאוד, או כשאין שום שיפור אחרי 3 חודשים. לפעמים מוסיפים זריקה או טיפול נוסף.',
    stages: [
      {
        name: 'שלב כואב – תנועה עדינה',
        when: 'כשהכאב חזק והתנועה מוגבלת',
        items: [T('pendulum', 3, 60), R('flexion_supine', 2, 10, { note: 'היד הבריאה עוזרת' }), R('wall_walk', 2, 8), R('scap_squeeze', 2, 10, { hold: 5 })],
      },
      {
        name: 'שלב קפוא – מתיחות',
        when: 'כשהכאב פחת אבל הכתף עדיין נוקשה',
        items: [R('flexion_supine', 3, 10), R('wall_walk', 3, 10), T('er_stretch_door', 3, 30), T('towel_ir_stretch', 3, 30), T('stretch_shoulder', 3, 30), T('sleeper', 3, 30)],
      },
      {
        name: 'הפשרה – חיזוק',
        when: 'כשהתנועה חוזרת',
        items: [R('shoulder_flex_rom', 3, 10), R('shoulder_abd_rom', 3, 10), R('ext_rot_band', 3, 15), R('int_rot_band', 3, 15), R('row_band', 3, 12), T('er_stretch_door', 2, 30)],
      },
    ],
  },
  // ================================================================ neck & back
  {
    id: 'neck',
    he: 'כאבי צוואר וצוואר תפוס',
    area: 'צוואר וגב',
    icon: '🦒',
    about: 'כאב ונוקשות בצוואר ובשרירי הכתפיים העליונים, לרוב מישיבה ממושכת מול מסך, שינה בתנוחה לא נוחה או מתח.',
    tips: 'מסך בגובה העיניים, הפסקה קצרה כל 30–45 דקות, כרית שתומכת בצוואר. חום מקומי מרגיע את השרירים.',
    doctor: 'כאב אחרי תאונה או נפילה, נימול או חולשה ביד, סחרחורת או הפרעות בראייה, חום עם צוואר נוקשה וכאב ראש חזק – מיד לרופא.',
    stages: [
      {
        name: 'הרגעה',
        when: S1,
        items: [R('chin_tuck', 2, 10, { hold: 5 }), R('neck_rom', 2, 5), T('stretch_neck', 2, 30, { each: true }), T('levator_stretch', 2, 30, { each: true }), R('scap_squeeze', 2, 10, { hold: 5 })],
      },
      {
        name: 'חיזוק',
        when: S2,
        items: [R('neck_iso', 2, 4, { hold: 5, note: 'כל כיוון = חזרה' }), R('chin_tuck_lift', 2, 6, { hold: 10 }), R('row_band', 3, 12), R('wall_slide', 2, 10)],
      },
      {
        name: 'יציבה וחזרה לפעילות',
        when: S3,
        items: [R('chin_tuck_lift', 3, 8, { hold: 10 }), R('ytw', 2, 8), R('face_pull', 3, 15), R('band_pull_apart', 3, 15), T('stretch_chest', 2, 30)],
      },
    ],
  },
  {
    id: 'low_back',
    he: 'כאב גב תחתון',
    area: 'צוואר וגב',
    icon: '🔙',
    about: 'כאב בגב התחתון בלי סימנים מסוכנים – הסוג הנפוץ ביותר. ברוב המקרים משתפר תוך כמה ימים עד שבועות. תנועה עדינה ושגרה עוזרות יותר ממנוחה במיטה.',
    tips: 'להמשיך לזוז ולהלך כל יום, להימנע ממנוחה ממושכת במיטה, להרים דברים עם כפיפה מהירכיים. בתרגילים – לבחור את מה שמקל.',
    doctor: 'מיד למיון: נימול באזור המפשעה או הישבן, קושי לשלוט בשתן או ביציאות, חולשה שמחמירה ברגליים. לרופא: חום, ירידה במשקל בלי סיבה, כאב אחרי נפילה, כאב לילה קבוע, או היסטוריה של סרטן.',
    stages: [
      {
        name: 'הרגעה ותנועה',
        when: S1,
        items: [R('pelvic_tilt', 2, 10, { hold: 5 }), T('knees_chest', 3, 30), T('twist_lying', 2, 20, { each: true }), R('cat_cow', 2, 10), R('prone_press_up', 2, 10, { note: 'רק אם זה מקל' })],
      },
      {
        name: 'ייצוב',
        when: S2,
        items: [R('bridge', 3, 12), R('bird_dog', 3, 8, { each: true }), R('dead_bug', 3, 8, { each: true }), T('side_plank_knee', 3, 20, { each: true }), T('child_pose', 2, 30)],
      },
      {
        name: 'חזרה לפעילות',
        when: S3,
        items: [R('hip_hinge_dowel', 3, 10), R('bridge_single', 3, 8, { each: true }), T('side_plank', 3, 25, { each: true }), T('plank', 3, 30), R('sit_stand', 3, 12)],
      },
    ],
  },
  {
    id: 'sciatica',
    he: 'סיאטיקה (כאב שיורד לרגל)',
    area: 'צוואר וגב',
    icon: '⚡',
    about: 'כאב, עקצוץ או נימול שיורדים מהגב או מהישבן לאורך הרגל, לרוב בגלל לחץ על שורש עצב. סימן טוב: כשהכאב "חוזר" מהרגל לכיוון הגב.',
    tips: 'לבחור תרגילים שמקטינים את הכאב ברגל. לעצור כל תרגיל שמוריד את הכאב נמוך יותר ברגל. ישיבה ממושכת מחמירה – לקום כל חצי שעה.',
    doctor: 'מיד למיון: נימול במפשעה או בישבן, קושי לשלוט בשתן או ביציאות, "כף רגל נופלת" או חולשה שמחמירה. לרופא: כאב חזק שלא משתפר אחרי שבועיים–שלושה.',
    stages: [
      {
        name: 'הקלה',
        when: S1,
        items: [R('prone_press_up', 2, 10, { note: 'רק אם הכאב ברגל קטן' }), R('pelvic_tilt', 2, 10, { hold: 5 }), T('knees_chest', 2, 30), T('piriformis_stretch', 2, 30, { each: true })],
      },
      {
        name: 'החלקת עצב וייצוב',
        when: 'כשהכאב ברגל פחת',
        items: [R('sciatic_glide', 2, 10, { each: true }), R('bridge', 3, 10), R('bird_dog', 3, 8, { each: true }), R('cat_cow', 2, 10), T('hamstring_strap', 2, 30, { each: true, note: 'עדין, בלי עקצוץ' })],
      },
      {
        name: 'חזרה לפעילות',
        when: S3,
        items: [R('dead_bug', 3, 8, { each: true }), T('side_plank_knee', 3, 25, { each: true }), R('bridge_march', 3, 10), R('sit_stand', 3, 12), R('hip_hinge_dowel', 3, 10)],
      },
    ],
  },
  // ================================================================ hip & knee
  {
    id: 'hip',
    he: 'כאב בירך (בורסיטיס / שחיקה)',
    area: 'ירך וברך',
    icon: '🦴',
    about: 'כאב בצד החיצוני של הירך (בורסיטיס או גידי הישבן) או במפשעה ובירך (שחיקת מפרק). כואב בשכיבה על הצד, בעלייה במדרגות ובקימה מישיבה.',
    tips: 'בבורסיטיס – לא לשכב על הצד הכואב, לא לשבת עם רגל על רגל ולא לעמוד "על ירך אחת". בשחיקה – תנועה יומיומית עדינה (הליכה, אופניים, מים) טובה למפרק.',
    doctor: 'כאב חזק אחרי נפילה (במיוחד בגיל מבוגר – חשש לשבר), אי יכולת לדרוך, חום או נפיחות, כאב לילה קבוע.',
    stages: [
      {
        name: 'הרגעה',
        when: S1,
        items: [R('bridge', 2, 10), R('clamshell', 2, 12, { each: true }), R('heel_slide', 2, 10, { each: true }), T('stretch_hip_flexor', 2, 30, { each: true }), T('piriformis_stretch', 2, 30, { each: true })],
      },
      {
        name: 'חיזוק',
        when: S2,
        items: [R('side_leg_raise', 3, 12, { each: true }), R('hip_abd_standing', 3, 12), R('monster_walk', 3, 10), R('sit_stand', 3, 10), T('side_plank_knee', 3, 20, { each: true })],
      },
      {
        name: 'חזרה לפעילות',
        when: S3,
        items: [R('bridge_single', 3, 10, { each: true }), R('step_up', 3, 10, { each: true }), R('step_up_lateral', 3, 10), T('balance_single', 3, 30, { each: true }), R('hip_hike', 3, 12, { each: true })],
      },
    ],
  },
  {
    id: 'knee_pfps',
    he: 'כאב בקדמת הברך (ברך-פיקה)',
    area: 'ירך וברך',
    icon: '🦵',
    about: 'כאב סביב או מאחורי הפיקה – בירידה במדרגות, בכריעה, אחרי ישיבה ממושכת עם ברכיים כפופות ובריצה. נפוץ מאוד אצל רצים. חיזוק הירך והישבן הוא הטיפול העיקרי.',
    tips: 'להפחית זמנית ריצה במורד, קפיצות וכריעות עמוקות. להגדיל עומס בהדרגה. נעליים מתאימות.',
    doctor: 'הברך "ננעלת" או "בורחת", נפיחות גדולה, כאב אחרי מכה או סיבוב חד, אי יכולת ליישר את הברך.',
    stages: [
      {
        name: 'הרגעה',
        when: S1,
        items: [R('quad_set', 2, 10, { hold: 5 }), R('straight_leg_raise', 3, 10, { each: true }), R('clamshell', 3, 15, { each: true }), R('side_leg_raise', 2, 12, { each: true }), T('hamstring_strap', 2, 30, { each: true }), T('stretch_calf', 2, 30, { each: true })],
      },
      {
        name: 'חיזוק',
        when: S2,
        items: [T('wall_sit', 4, 30, { note: 'זווית שלא כואבת' }), R('sit_stand', 3, 12), R('tke', 3, 15, { each: true }), R('monster_walk', 3, 10), R('step_up', 3, 10, { each: true, note: 'מדרגה נמוכה' }), R('bridge', 3, 12)],
      },
      {
        name: 'חזרה לפעילות',
        when: S3,
        items: [R('step_down', 3, 10, { each: true, tempo: 5 }), T('spanish_squat', 4, 45), R('lunge_reverse', 3, 8, { each: true }), T('balance_single', 3, 30, { each: true }), R('squat', 3, 12, { note: 'עד עומק בלי כאב' })],
      },
    ],
  },
  {
    id: 'patellar_tendon',
    he: 'דלקת בגיד הפיקה (ברך קופץ)',
    area: 'ירך וברך',
    icon: '🏀',
    about: 'כאב ממוקד ממש מתחת לפיקה, בקפיצות, בריצה ובכריעה. עומס יתר על גיד הפיקה. הגיד אוהב עומס הדרגתי – מנוחה מוחלטת לא מרפאת אותו.',
    tips: 'כאב עד 3 מתוך 10 בזמן התרגיל מותר, ובתנאי שלמחרת בבוקר הוא לא גבוה יותר. קפיצות חוזרות רק בסוף.',
    doctor: 'כאב חד פתאומי עם "קליק" וחוסר יכולת ליישר את הברך (חשש לקרע), נפיחות גדולה, או כשאין שיפור אחרי 3 חודשים.',
    stages: [
      {
        name: 'הרגעה – החזקות',
        when: S1,
        items: [T('spanish_squat', 5, 45, { note: '2 דקות מנוחה בין סטים' }), T('wall_sit', 4, 45), R('quad_set', 2, 10, { hold: 5 })],
      },
      {
        name: 'חיזוק איטי',
        when: S2,
        items: [R('decline_squat', 3, 15, { tempo: 6, note: '3 שניות למטה, 3 למעלה' }), R('knee_ext_seated', 3, 12, { each: true, tempo: 6 }), R('sit_stand', 3, 12, { tempo: 5 }), R('bridge', 3, 12), T('stretch_quad', 2, 30, { each: true })],
      },
      {
        name: 'כוח וחזרה לספורט',
        when: S3,
        items: [R('squat', 4, 8, { tempo: 5 }), R('step_down', 3, 10, { each: true, tempo: 5 }), R('lunge_reverse', 3, 8, { each: true }), R('calf_single', 3, 12, { each: true }), T('hop_single', 3, 20, { each: true, note: 'רק אם הכל בלי כאב' })],
      },
    ],
  },
  {
    id: 'knee_post_op',
    he: 'אחרי ניתוח ברך (רצועה / מניסקוס)',
    area: 'ירך וברך',
    icon: '🩼',
    about: 'תרגילים נפוצים אחרי ניתוח ברך. חשוב מאוד: כל ניתוח שונה, והמנתח או הפיזיותרפיסט קובעים מה מותר ומתי. להשתמש בזה רק כתזכורת לתרגילים שהם נתנו.',
    tips: 'קירור והרמת הרגל אחרי התרגול, ליישר את הברך עד הסוף כבר מההתחלה (אם מותר), לא לדלג על שלבים.',
    doctor: 'מיד: חום, אדמומיות או הפרשה מהחתך, כאב ונפיחות חדשים בשוק (חשש לקריש), קוצר נשימה. ובכל שאלה על מה מותר – לשאול את הצוות המטפל.',
    stages: [
      {
        name: 'שבועות ראשונים',
        when: 'רק לפי הוראות המנתח',
        items: [R('ankle_pumps', 3, 20), R('quad_set', 3, 10, { hold: 5 }), R('heel_slide', 3, 10), R('straight_leg_raise', 3, 10), R('short_arc', 3, 10), R('ham_set', 2, 10, { hold: 5 })],
      },
      {
        name: 'חיזוק',
        when: 'כשהמנתח או הפיזיותרפיסט אישרו',
        items: [R('tke', 3, 15), R('sit_stand', 3, 10), R('bridge', 3, 12), R('calf', 3, 15), R('leg_curl_standing', 3, 12), T('balance_single', 3, 30)],
      },
      {
        name: 'שיווי משקל וחזרה',
        when: 'רק באישור הצוות המטפל',
        items: [R('step_up', 3, 10), R('step_down', 3, 10, { tempo: 5 }), R('monster_walk', 3, 10), R('lunge_reverse', 3, 8, { each: true }), T('balance_eyes_closed', 3, 20)],
      },
    ],
  },
  {
    id: 'hamstring',
    he: 'מתיחה / קרע בשריר הירך האחורי',
    area: 'ירך וברך',
    icon: '🏃',
    about: 'כאב חד מאחורי הירך שהופיע בזמן ריצה מהירה או מתיחה, לפעמים עם שטף דם. רוב המתיחות מחלימות תוך שבועות עם חיזוק הדרגתי.',
    tips: 'בימים הראשונים – לא למתוח חזק ולא לעסות חזק. ללכת בצעדים רגילים בלי כאב. ספרינטים רק בסוף.',
    doctor: 'שטף דם גדול, "קליק" עם חוסר יכולת ללכת, כאב קרוב לעצם הישיבה (חשש לתלישת גיד) – לרופא אורתופד.',
    stages: [
      {
        name: 'הרגעה',
        when: S1,
        items: [R('ham_set', 3, 6, { hold: 10, note: 'בערך 50% מהכוח' }), R('heel_slide', 2, 10), T('bridge_hold', 3, 20), R('pelvic_tilt', 2, 10, { hold: 5 })],
      },
      {
        name: 'חיזוק',
        when: S2,
        items: [R('bridge', 3, 12), R('bridge_single', 3, 8, { each: true }), R('leg_curl_band', 3, 12), R('rdl_db', 3, 10, { tempo: 5, note: 'משקל קל, גב ישר' }), T('hamstring_strap', 2, 30, { note: 'עדין' })],
      },
      {
        name: 'כוח וחזרה לספורט',
        when: S3,
        items: [R('nordic', 3, 5, { tempo: 6, note: 'יורדים כמה שאפשר לאט' }), R('rdl_single', 3, 8, { each: true }), R('leg_curl_ball', 3, 10), R('bridge_march', 3, 10)],
      },
    ],
  },
  // ================================================================ ankle & foot
  {
    id: 'ankle_sprain',
    he: 'נקע בקרסול',
    area: 'קרסול וכף רגל',
    icon: '🦶',
    about: 'נקע "רגיל" – כף הרגל התהפכה פנימה ונפגעו הרצועות בצד החיצוני. נפיחות וכחול. תנועה מוקדמת וחיזוק מונעים נקעים חוזרים.',
    tips: 'בימים הראשונים: מנוחה יחסית, קירור, הרמת הרגל, תחבושת לחץ. לדרוך ככל שהכאב מאפשר. אחרי החלמה – תרגילי שיווי משקל לפחות 6 שבועות.',
    doctor: 'אי יכולת לדרוך 4 צעדים, כאב בלחיצה על העצם הבולטת של הקרסול או על בסיס האצבע הקטנה (חשש לשבר), נפיחות גדולה מאוד, נימול.',
    stages: [
      {
        name: 'ימים ראשונים',
        when: S1,
        items: [R('ankle_pumps', 3, 20), R('ankle_alphabet', 2, 1, { tempo: 60, note: 'כל הא-ב = חזרה' }), T('towel_scrunch', 2, 60), T('stretch_calf', 2, 30, { note: 'עדין' })],
      },
      {
        name: 'חיזוק',
        when: S2,
        items: [R('ankle_band_ev', 3, 15), R('ankle_band_inv', 3, 15), R('ankle_band_df', 3, 15), R('ankle_band_pf', 3, 15), R('calf', 3, 15), T('balance_single', 3, 30)],
      },
      {
        name: 'שיווי משקל וחזרה לספורט',
        when: S3,
        items: [R('calf_single', 3, 12), T('balance_eyes_closed', 3, 30), R('step_up_lateral', 3, 10), R('lunge', 3, 8, { each: true }), T('hop_single', 3, 20, { note: 'רק בלי כאב' })],
      },
    ],
  },
  {
    id: 'achilles',
    he: 'דלקת בגיד אכילס',
    area: 'קרסול וכף רגל',
    icon: '👟',
    about: 'כאב ונוקשות בגיד שמאחורי העקב, בעיקר בבוקר ובתחילת הליכה או ריצה. עומס יתר על הגיד – והוא מחלים בעיקר מחיזוק הדרגתי.',
    tips: 'כאב עד 3–4 מתוך 10 בזמן התרגילים מותר אם הוא נרגע עד למחרת בבוקר. כאב צמוד לעקב עצמו – לא לרדת מתחת לגובה המדרגה ולא למתוח חזק.',
    doctor: 'כאב חד פתאומי כמו "בעיטה" בעקב וקושי לעלות על הבהונות (חשש לקרע – מיד), נפיחות גדולה, או כשאין שיפור אחרי 3 חודשים.',
    stages: [
      {
        name: 'הרגעה – החזקות',
        when: S1,
        items: [T('calf_iso', 5, 45, { note: 'קודם על שתי רגליים' }), R('calf_seated', 3, 15), T('soleus_stretch', 2, 30, { note: 'עדין' })],
      },
      {
        name: 'חיזוק',
        when: S2,
        items: [R('calf', 3, 15, { tempo: 5 }), R('heel_drop', 3, 15, { tempo: 5, note: 'בכאב צמוד לעקב – רק עד גובה המדרגה' }), R('calf_seated', 3, 15), T('calf_iso', 3, 45, { note: 'רגל אחת' })],
      },
      {
        name: 'כוח וחזרה לריצה',
        when: S3,
        items: [R('calf_single', 3, 12, { tempo: 5 }), R('heel_drop', 3, 15, { tempo: 5, note: 'עם תיק עם משקל' }), R('step_up', 3, 10), T('hop_single', 3, 20, { note: 'רק בלי כאב' })],
      },
    ],
  },
  {
    id: 'plantar',
    he: 'דורבן (כאב בעקב / פלנטר פאשייטיס)',
    area: 'קרסול וכף רגל',
    icon: '🦶',
    about: 'כאב בתחתית העקב, חזק במיוחד בצעדים הראשונים בבוקר או אחרי ישיבה. עומס על רקמת החיבור שבכף הרגל. משתפר לאט – לרוב תוך כמה חודשים.',
    tips: 'מתיחה לפני שקמים מהמיטה, נעליים תומכות (לא ללכת יחף על משטח קשה), מדרס רך בעקב עשוי לעזור, ירידה הדרגתית בעומס של עמידה וריצה.',
    doctor: 'כאב אחרי נפילה או קפיצה, נימול או שריפה בכף הרגל, נפיחות או חום, כאב גם במנוחה ובלילה, או כשאין שיפור אחרי 3 חודשים.',
    stages: [
      {
        name: 'הרגעה',
        when: S1,
        items: [T('plantar_stretch', 3, 30), T('foot_roll', 1, 120), T('stretch_calf', 3, 30), T('soleus_stretch', 3, 30)],
      },
      {
        name: 'חיזוק',
        when: S2,
        items: [R('heel_raise_towel', 3, 12, { tempo: 8, note: '3 למעלה, 2 החזקה, 3 למטה' }), R('short_foot', 3, 10, { hold: 5 }), T('towel_scrunch', 2, 60), R('calf', 3, 15), T('plantar_stretch', 2, 30)],
      },
      {
        name: 'חזרה לפעילות',
        when: S3,
        items: [R('heel_raise_towel', 4, 10, { tempo: 8, note: 'עם תיק עם משקל' }), R('calf_single', 3, 12), T('balance_single', 3, 30), R('step_up', 3, 10)],
      },
    ],
  },
];

export interface RehabExInfo {
  id: string;
  he: string;
  en: string;
  how: string;
  cam: boolean; // the camera can count / time it
  eq?: string;
}

/** one exercise of a plan: from the guided list or the camera catalogue */
export function rehabEx(id: string): RehabExInfo | null {
  const g = GUIDED[id];
  if (g) return { id, he: g.he, en: g.en, how: g.how, cam: false, eq: g.eq };
  const p = CATALOG.find((x) => x.id === id);
  if (!p) return null;
  return { id, he: p.he, en: p.en, how: howTo(id) ?? '', cam: true, eq: p.equipment || undefined };
}

export const injuryOf = (id: string | null | undefined) => INJURIES.find((x) => x.id === id) ?? null;

/** "3 × 15", "5 × 45 שנ׳", "2 × 10 (החזקה 5 שנ׳)", "+ כל צד" */
export function doseText(it: RehabItem): string {
  const base = it.sec ? `${it.sets} × ${it.sec} שנ׳` : `${it.sets} × ${it.reps ?? 10}`;
  const hold = it.hold ? ` · החזקה ${it.hold} שנ׳` : '';
  return `${base}${hold}${it.each ? ' · כל צד' : ''}`;
}

export const REP_SEC = 3;
export const RELAX_SEC = 2;
/** rest between sets: shorter after a stretch */
export const restOf = (it: RehabItem) => (it.sec && it.sec <= 30 ? 15 : it.sec ? 30 : 30);

/** seconds one set takes (for the time estimate) */
export function setSec(it: RehabItem): number {
  if (it.sec) return it.sec;
  const reps = it.reps ?? 10;
  return it.hold ? reps * (it.hold + RELAX_SEC) : reps * (it.tempo ?? REP_SEC);
}

/** whole stage, in minutes (work + rest, both sides) */
export function stageMinutes(st: RehabStage): number {
  let s = 0;
  for (const it of st.items) {
    const n = it.sets * (it.each ? 2 : 1);
    s += n * setSec(it) + (n - 1) * restOf(it) + 20;
  }
  return Math.max(1, Math.round(s / 60));
}

export const rehabYoutube = (en: string) =>
  `https://www.youtube.com/results?search_query=${encodeURIComponent(`${en} physical therapy exercise`)}`;

/** every exercise used in an area's plans, in order of appearance */
export function areaExercises(area: string): string[] {
  const out: string[] = [];
  for (const inj of INJURIES) if (inj.area === area) for (const st of inj.stages) for (const it of st.items) if (!out.includes(it.ex)) out.push(it.ex);
  return out;
}

/** the dose an exercise has in its first plan (for "▶️ רק התרגיל הזה" from the full list) */
export function defaultItem(id: string): RehabItem {
  for (const inj of INJURIES) for (const st of inj.stages) for (const it of st.items) if (it.ex === id) return it;
  return { ex: id, sets: 2, reps: 10 };
}
