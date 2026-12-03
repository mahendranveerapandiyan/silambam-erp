/*
 * GSTIN / PAN helpers (no network): validate the 15-character GSTIN with its check digit and read
 * the state, PAN and constitution (from the PAN's 4th letter) out of it.
 *   GSTIN = 2-digit state code + 10-character PAN + entity number + 'Z' + check character
 */

export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram',
  '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala',
  '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '96': 'Foreign Country (overseas)', '97': 'Other Territory',
};

/** Constitution from the 4th letter of a PAN. */
export const PAN_TYPES: Record<string, string> = {
  P: 'Individual / Proprietor', C: 'Company', H: 'Hindu Undivided Family', F: 'Firm / LLP', A: 'Association of Persons', T: 'Trust',
  B: 'Body of Individuals', L: 'Local Authority', J: 'Artificial Juridical Person', G: 'Government',
};

export const PAN_RE = /^[A-Z]{3}[PCHFATBLJG][A-Z][0-9]{4}[A-Z]$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{3}[PCHFATBLJG][A-Z][0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The check character of the first 14 characters of a GSTIN. */
export function gstinCheckChar(first14: string) {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

export type GstinInfo = { ok: true; gstin: string; stateCode: string; state: string; pan: string; constitution: string; isIndividual: boolean } | { ok: false; error: string };

export function parseGstin(raw: string | null | undefined): GstinInfo {
  const g = String(raw ?? '').toUpperCase().replace(/\s/g, '');
  if (g.length !== 15) return { ok: false, error: 'A GSTIN has 15 characters' };
  if (!GSTIN_RE.test(g)) return { ok: false, error: 'This is not in GSTIN format (e.g. 33ABCDE1234F1Z5)' };
  const state = GST_STATES[g.slice(0, 2)];
  if (!state) return { ok: false, error: `${g.slice(0, 2)} is not a GST state code` };
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return { ok: false, error: 'The last character (check digit) does not match – please check the GSTIN' };
  const pan = g.slice(2, 12);
  return { ok: true, gstin: g, stateCode: g.slice(0, 2), state, pan, constitution: PAN_TYPES[pan[3]] ?? 'Other', isIndividual: pan[3] === 'P' };
}
