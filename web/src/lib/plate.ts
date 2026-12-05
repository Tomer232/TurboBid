const SEPARATORS = /[\s-]/g;
const PLATE = /^\d{7,8}$/;

/** L-2: a plate is 7 or 8 digits once dashes and spaces are removed; anything else is null. */
export function normalizePlate(typed: string): string | null {
  const digits = typed.replace(SEPARATORS, "");
  return PLATE.test(digits) ? digits : null;
}
