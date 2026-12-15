/** 065H: how buyers write makes and models in either language. A copy of
 * `libs/common/src/tb_common/vehicle_names.py`, which the services read; the parity test keeps
 * the two in step. Only these spellings are known: no name is guessed by transliteration. */

/** Make key to its Hebrew spellings. */
const HEBREW_MAKE_NAMES: Record<string, readonly string[]> = {
  alfa_romeo: ["אלפא רומיאו"],
  audi: ["אאודי", "אודי"],
  bmw: ["ב.מ.וו", "במוו", "בי אם וו"],
  chery: ["צ׳רי"],
  chevrolet: ["שברולט"],
  citroen: ["סיטרואן"],
  cupra: ["קופרה"],
  dacia: ["דאצ׳יה", "דאציה"],
  daihatsu: ["דייהטסו"],
  dodge: ["דודג׳"],
  fiat: ["פיאט"],
  ford: ["פורד"],
  geely: ["ג׳ילי"],
  honda: ["הונדה"],
  hyundai: ["יונדאי"],
  isuzu: ["איסוזו"],
  jaguar: ["יגואר"],
  jeep: ["ג׳יפ"],
  kia: ["קיה"],
  land_rover: ["לנד רובר"],
  lexus: ["לקסוס"],
  mazda: ["מאזדה", "מזדה"],
  mercedes_benz: ["מרצדס", "מרצדס בנץ", "בנץ"],
  mg: ["אם ג׳י"],
  mini: ["מיני"],
  mitsubishi: ["מיצובישי"],
  nissan: ["ניסאן", "ניסן"],
  opel: ["אופל"],
  peugeot: ["פיג׳ו", "פיז׳ו", "פג׳ו"],
  polestar: ["פולסטאר"],
  porsche: ["פורשה"],
  renault: ["רנו"],
  seat: ["סיאט"],
  skoda: ["סקודה"],
  smart: ["סמארט"],
  ssangyong: ["סאנגיונג"],
  subaru: ["סובארו"],
  suzuki: ["סוזוקי"],
  tesla: ["טסלה"],
  toyota: ["טויוטה"],
  volkswagen: ["פולקסווגן", "פולקסוואגן"],
  volvo: ["וולוו"],
};

/** Short English names buyers use for a make. */
const ENGLISH_MAKE_ALIASES: Record<string, string> = {
  vw: "volkswagen",
  mercedes: "mercedes_benz",
  benz: "mercedes_benz",
  chevy: "chevrolet",
};

/** A model's registry commercial name to its Hebrew spellings. */
const HEBREW_MODEL_NAMES: Record<string, readonly string[]> = {
  ARONA: ["ארונה"],
  ASTRA: ["אסטרה"],
  ATECA: ["אטקה"],
  CAMRY: ["קאמרי"],
  CIVIC: ["סיוויק", "סיביק"],
  CLIO: ["קליאו"],
  COROLLA: ["קורולה"],
  CORSA: ["קורסה"],
  ELANTRA: ["אלנטרה"],
  FABIA: ["פאביה"],
  FIESTA: ["פיאסטה"],
  FOCUS: ["פוקוס"],
  FORESTER: ["פורסטר"],
  GOLF: ["גולף"],
  IBIZA: ["איביזה"],
  IMPREZA: ["אימפרזה"],
  IONIQ: ["איוניק"],
  KAROQ: ["קארוק"],
  KODIAQ: ["קודיאק"],
  KONA: ["קונה"],
  KUGA: ["קוגה"],
  LEON: ["לאון"],
  MEGANE: ["מגאן"],
  MICRA: ["מיקרה"],
  NIRO: ["נירו"],
  OCTAVIA: ["אוקטביה", "אוקטאביה"],
  OUTLANDER: ["אאוטלנדר"],
  PASSAT: ["פאסאט", "פסאט"],
  PICANTO: ["פיקנטו"],
  POLO: ["פולו"],
  PRIUS: ["פריוס"],
  QASHQAI: ["קשקאי"],
  SORENTO: ["סורנטו"],
  SPORTAGE: ["ספורטאז׳"],
  SUPERB: ["סופרב"],
  SWIFT: ["סוויפט"],
  TIGUAN: ["טיגואן"],
  TUCSON: ["טוסון"],
  YARIS: ["יאריס"],
};

/** Every known spelling, in either language, to the name it spells: "מיצובישי" and
 * "mitsubishi" both to "mitsubishi", "קורולה" and "corolla" to "corolla". */
export function nameSpellings(): ReadonlyMap<string, string> {
  const spellings = new Map<string, string>();
  for (const [make, hebrew] of Object.entries(HEBREW_MAKE_NAMES)) {
    spellings.set(make.replace("_", " "), make);
    for (const spelling of hebrew) spellings.set(spelling, make);
  }
  for (const [alias, make] of Object.entries(ENGLISH_MAKE_ALIASES)) spellings.set(alias, make);
  for (const [model, hebrew] of Object.entries(HEBREW_MODEL_NAMES)) {
    const key = model.toLowerCase();
    spellings.set(key, key);
    for (const spelling of hebrew) spellings.set(spelling, key);
  }
  return spellings;
}
