// Puts designation buttons in order of seniority. Unknown titles go last, alphabetically.
const ORDER = [
  /\b(md|ceo|managing director)\b/, /\bchief\b(?! manager)|^c[a-z]o\b/, /\bevp\b|executive vice president/, /\bsvp\b|\b(senior|sr\.?) (vp|vice president)/,
  /\bdvp\b|deputy (vp|vice president)/, /\bavp\b|(assistant|associate|asst\.?) (vp|vice president)/, /\bvp\b|vice president/,
  /\bhead\b|director/, /\b(senior|sr\.?|chief) manager/, /\b(deputy|dy\.?) manager/, /\b(assistant|asst\.?|associate) manager/, /manager/,
  /\b(senior|sr\.?)\b/, /executive|officer|analyst|associate/, /trainee|intern/,
];
// Pattern order above is for matching; this is the order people expect to read (VP sits above DVP and AVP).
const PLACE = [0, 1, 2, 3, 5, 6, 4, 7, 8, 10, 11, 9, 12, 13, 15];
const rank = (d) => { const i = ORDER.findIndex((r) => r.test(d.toLowerCase())); return i < 0 ? 14 : PLACE[i]; };
// First guess at the category: VP, SVP, EVP, chiefs and MD/CEO. The organiser can correct any designation.
export const isSenior = (d) => rank(d) <= 4;
export const bySeniority = (a, b) => rank(a) - rank(b) || a.localeCompare(b);
