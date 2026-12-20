// הגדרות השדות של האפליקציה – מקור אחד לטפסים, לתצוגה, להדפסה ולייצוא לאקסל.

export const APP_VERSION = '1.1.0';

export const SECTIONS = {
  garden: {
    title: 'הגן',
    fields: [
      { key: 'name', label: 'שם הגן', xl: 'שם הגן', required: true },
      { key: 'code', label: 'סמל הגן', xl: 'סמל הגן', inputmode: 'numeric' },
      { key: 'city', label: 'יישוב', xl: 'יישוב', list: true },
      { key: 'address', label: 'כתובת', xl: 'כתובת הגן' },
      { key: 'phone', label: 'טלפון', xl: 'טלפון הגן', type: 'tel' },
      { key: 'level', label: 'דרגה', xl: 'דרגה', list: true },
      { key: 'seniority', label: 'וותק', xl: 'וותק' },
      { key: 'childrenAge', label: 'גיל ילדי הגן', xl: 'גיל ילדי הגן', list: true },
    ],
  },
  teacher: {
    title: 'הגננת',
    fields: [
      { key: 'teacherName', label: 'שם הגננת', xl: 'שם הגננת' },
      { key: 'teacherId', label: 'ת"ז', xl: 'ת"ז גננת', inputmode: 'numeric' },
      { key: 'teacherEmail', label: 'דוא"ל', xl: 'דוא"ל גננת', type: 'email' },
      { key: 'teacherPhone', label: 'טלפון', xl: 'טלפון גננת', type: 'tel' },
      { key: 'teacherMobile', label: 'פלאפון', xl: 'פלאפון גננת', type: 'tel' },
      { key: 'teacherAddress', label: 'כתובת', xl: 'כתובת גננת' },
    ],
  },
  owner: {
    title: 'בעלות',
    fields: [
      { key: 'ownerName', label: 'בעלות / רשת', xl: 'בעלות', list: true },
      { key: 'ownerManager', label: 'מנהל', xl: 'מנהל בעלות' },
      { key: 'ownerEmail', label: 'דוא"ל', xl: 'דוא"ל בעלות', type: 'email' },
      { key: 'ownerPhone', label: 'טלפון', xl: 'טלפון בעלות', type: 'tel' },
      { key: 'ownerOfficePhone', label: "טל' משרד", xl: "טל' משרד בעלות", type: 'tel' },
    ],
  },
  coord: {
    title: 'רכזת',
    fields: [
      { key: 'coordName', label: 'שם מרכזת גנים', xl: 'רכזת גנים', list: true },
      { key: 'coordEmail', label: 'דוא"ל', xl: 'דוא"ל רכזת', type: 'email' },
      { key: 'coordPhone', label: 'טלפון', xl: 'טלפון רכזת', type: 'tel' },
    ],
  },
};

/** סדר הצגה בטופס ובמסך הגן */
export const FORM_ORDER = ['garden', 'teacher', 'owner', 'coord'];
/** סדר כמו בטופס הנייר המקורי (להדפסה) */
export const PAPER_ORDER = ['owner', 'coord', 'garden', 'teacher'];

export const ALL_GARDEN_FIELDS = FORM_ORDER.flatMap((s) => SECTIONS[s].fields);

/** שדות הטקסט של הביקור – כמו העמודות בטבלת הנייר */
export const VISIT_TEXT_FIELDS = [
  { key: 'goals', label: 'יעדים בלמידה' },
  { key: 'natureCorner', label: 'פינת טבע' },
  { key: 'impression', label: 'התרשמות' },
  { key: 'notes', label: 'הערות' },
];

/** סינון מרובה לפי ערכים של שדות הגן */
export const FACETS = [
  { key: 'ownerName', label: 'בעלות / רשת' },
  { key: 'coordName', label: 'רכזת' },
  { key: 'city', label: 'יישוב' },
  { key: 'level', label: 'דרגה' },
  { key: 'childrenAge', label: 'גיל ילדים' },
];

/** שדות שהחיפוש החופשי עובר עליהם */
export const SEARCH_FIELDS = [
  'name', 'code', 'city', 'address', 'ownerName', 'ownerManager', 'coordName',
  'teacherName', 'phone', 'teacherPhone', 'teacherMobile', 'level',
];

/** כשבוחרים בעלות/רכזת שכבר קיימת בגן אחר – למלא אוטומטית את פרטי הקשר */
export const AUTOFILL = {
  ownerName: ['ownerManager', 'ownerEmail', 'ownerPhone', 'ownerOfficePhone'],
  coordName: ['coordEmail', 'coordPhone'],
};
