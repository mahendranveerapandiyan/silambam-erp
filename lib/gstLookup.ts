import 'server-only';
import { sql } from './db';
import { GST_STATES, parseGstin } from './gst';

/*
 * Taxpayer details for a GSTIN from a GST lookup service (Configuration › Enterprise › GST number lookup).
 * The URL template takes {gstin} and {key}, e.g. https://sheet.gstincheck.co.in/check/{key}/{gstin}.
 * Answers in the GST portal's format (lgnm, tradeNam, sts, pradr.addr …) are understood.
 */
export type GstLookup = { configured: false } | { configured: true; ok: false; error: string }
  | { configured: true; ok: true; legalName: string | null; tradeName: string | null; status: string | null; registeredOn: string | null; constitution: string | null;
      address: { line1: string; line2: string; city: string; stateCode: string | null; pincode: string } };

const stateByName = Object.fromEntries(Object.entries(GST_STATES).map(([k, v]) => [v.toLowerCase(), k]));

export async function lookupGstin(enterpriseId: string, raw: string): Promise<GstLookup> {
  const [e] = await sql`select gst_lookup_url, gst_lookup_key from enterprise where id = ${enterpriseId}`;
  if (!e?.gst_lookup_url) return { configured: false };
  const g = parseGstin(raw);
  if (!g.ok) return { configured: true, ok: false, error: g.error };
  const url = String(e.gst_lookup_url).replace('{gstin}', encodeURIComponent(g.gstin)).replace('{key}', encodeURIComponent(e.gst_lookup_key ?? ''));
  let body: any;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!r.ok) return { configured: true, ok: false, error: `The GST lookup service answered ${r.status}` };
    body = await r.json();
  } catch (err) {
    return { configured: true, ok: false, error: `The GST lookup service could not be reached (${(err as Error).name === 'TimeoutError' ? 'timed out' : 'network error'})` };
  }
  if (body?.flag === false || body?.error) return { configured: true, ok: false, error: String(body?.message ?? body?.error ?? 'GSTIN not found') };
  const d = body?.data ?? body?.taxpayerInfo ?? body;
  const a = d?.pradr?.addr ?? {};
  const legal = d?.lgnm ?? d?.legalName ?? d?.legal_name ?? null;
  if (!legal && !d?.tradeNam) return { configured: true, ok: false, error: 'GSTIN not found in GST records' };
  const parts = (...x: (string | undefined)[]) => x.filter((v) => v && String(v).trim()).join(', ');
  const st = a.stcd ? stateByName[String(a.stcd).toLowerCase()] ?? null : null;
  return {
    configured: true, ok: true, legalName: legal, tradeName: d?.tradeNam ?? d?.tradeName ?? null, status: d?.sts ?? d?.status ?? null,
    registeredOn: d?.rgdt ?? null, constitution: d?.ctb ?? null,
    address: { line1: parts(a.flno, a.bno, a.bnm), line2: parts(a.st, a.loc), city: a.dst ?? a.city ?? a.loc ?? '', stateCode: st ?? g.stateCode, pincode: String(a.pncd ?? '') },
  };
}
