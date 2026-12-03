/** Payment terms of a party and the due date of a bill dated `d` (YYYY-MM-DD). Works in the browser and on the server. */
export const PAYMENT_TERMS: [string, string][] = [['DUE_ON_RECEIPT', 'Due on receipt'], ['END_OF_MONTH', 'Due end of the month'], ['END_OF_NEXT_MONTH', 'Due end of next month'], ['NET', 'Net – a number of days']];

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

export function dueDate(d: string, code: string | null | undefined, days?: number | null) {
  const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)) - 1, day = Number(d.slice(8, 10));
  switch (code) {
    case 'END_OF_MONTH': return iso(y, m + 1, 0);
    case 'END_OF_NEXT_MONTH': return iso(y, m + 2, 0);
    case 'NET': return iso(y, m, day + Number(days ?? 0));
    default: return d;
  }
}

export function termsLabel(code: string | null | undefined, days?: number | null) {
  if (code === 'NET') return `Net ${days ?? 0} days`;
  return PAYMENT_TERMS.find(([k]) => k === code)?.[1] ?? 'Due on receipt';
}
