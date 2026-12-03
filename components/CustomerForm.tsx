'use client';
import { useState } from 'react';
import { parseGstin, GST_STATES, PAN_RE, PAN_TYPES } from '@/lib/gst';

type C = Record<string, any> | null;

/** Customer: individual or company; a GSTIN is checked as it is typed and fills in state, PAN and constitution. */
export function CustomerForm({ c, nextCode, asSupplier = false }: { c: C; nextCode: string | null; asSupplier?: boolean }) {
  const [isCust, setIsCust] = useState<boolean>(c ? c.is_customer === 'Y' : !asSupplier);
  const [isSup, setIsSup] = useState<boolean>(c ? c.is_supplier === 'Y' : asSupplier);
  const [type, setType] = useState<string>(c?.customer_type ?? 'INDIVIDUAL');
  const [reg, setReg] = useState<boolean>(c?.gst_registered === 'Y');
  const [gstin, setGstin] = useState<string>(c?.gstin ?? '');
  const [pan, setPan] = useState<string>(c?.pan ?? '');
  const [state, setState] = useState<string>(c?.state_code ?? '33');
  const info = reg && gstin ? parseGstin(gstin) : null;
  const onGstin = (v: string) => {
    const g = v.toUpperCase().replace(/\s/g, '');
    setGstin(g);
    const p = parseGstin(g);
    if (p.ok) { setPan(p.pan); setState(p.stateCode); setType(p.isIndividual ? 'INDIVIDUAL' : 'COMPANY'); }
  };
  const company = type === 'COMPANY';
  const panBad = pan && !PAN_RE.test(pan);
  const L = ({ t, children, className = '' }: { t: string; children: React.ReactNode; className?: string }) => <label className={`block ${className}`}><span className="label">{t}</span>{children}</label>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 rounded-md bg-slate-50 p-2 text-sm" data-roles>
        <span className="font-semibold">This party is</span>
        <label className="flex items-center gap-1.5"><input type="checkbox" name="is_customer" value="Y" checked={isCust} onChange={(e) => setIsCust(e.target.checked)} /> a customer (we sell to them)</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" name="is_supplier" value="Y" checked={isSup} onChange={(e) => setIsSup(e.target.checked)} /> a supplier (we buy from them)</label>
        {!isCust && !isSup && <span className="text-red-700">Tick at least one</span>}
      </div>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Customer type">
        {[['INDIVIDUAL', 'Individual'], ['COMPANY', 'Company / Business']].map(([v, l]) => (
          <label key={v} className={`cursor-pointer rounded-full border px-4 py-1.5 text-sm ${type === v ? 'border-sky-600 bg-sky-50 font-semibold text-sky-800' : 'border-slate-300'}`}>
            <input type="radio" name="customer_type" value={v} checked={type === v} onChange={() => setType(v)} className="sr-only" />{l}</label>))}
        <label className="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" name="gst_registered" value="Y" checked={reg} onChange={(e) => setReg(e.target.checked)} /> GST registered (has a GSTIN)</label>
      </div>
      {reg && (
        <div className="grid gap-3 rounded-md border border-sky-200 bg-sky-50 p-3 sm:grid-cols-4" data-gst-box>
          <L t="GSTIN *"><input name="gstin" value={gstin} onChange={(e) => onGstin(e.target.value)} maxLength={15} required className="input font-mono uppercase" placeholder="15 characters" /></L>
          <div className="text-sm sm:col-span-3" data-gstin-result>
            {!gstin ? <span className="text-slate-500">Type the GSTIN – the state, PAN and constitution are read from it.</span>
              : info?.ok ? <span className="text-green-800">✓ Valid GSTIN · <b>{info.state}</b> ({info.stateCode}) · PAN {info.pan} · {info.constitution}</span>
              : <span className="text-red-700">✗ {info && !info.ok ? info.error : ''}</span>}
            <div className="text-xs text-slate-500">The registered name and address are as printed on the GST certificate – enter them below.</div>
          </div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-4">
        <L t="Code">{c ? <input value={c.code} readOnly className="input bg-slate-50 font-mono" /> : nextCode ? <input value={nextCode} readOnly aria-label="Next customer code" className="input bg-slate-50 font-mono" /> : <input name="code" required className="input uppercase" />}</L>
        <L t={company ? 'Registered (legal) name *' : 'Name *'} className="sm:col-span-2"><input name="name" defaultValue={c?.name ?? ''} required className="input" /></L>
        <L t="Active"><select name="active_flag" defaultValue={c?.active_flag ?? 'Y'} className="input"><option value="Y">Yes</option><option value="N">No</option></select></L>
        {company && <L t="Trade name"><input name="trade_name" defaultValue={c?.trade_name ?? ''} className="input" placeholder="Name on the shop board" /></L>}
        {company && <L t="Contact person"><input name="contact_person" defaultValue={c?.contact_person ?? ''} className="input" /></L>}
        <L t={company || !isCust ? 'Phone' : 'Phone *'}><input name="phone" defaultValue={c?.phone ?? ''} required={!company && isCust} inputMode="tel" className="input" /></L>
        <L t="Email"><input name="email" type="email" defaultValue={c?.email ?? ''} className="input" /></L>
        <L t="PAN"><input name="pan" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} maxLength={10} readOnly={!!info?.ok} className={`input font-mono uppercase ${info?.ok ? 'bg-slate-50' : ''}`} />
          {panBad && <span className="text-xs text-red-700">PAN is 10 characters, e.g. ABCDE1234F</span>}{pan && !panBad && <span className="text-xs text-slate-500">{PAN_TYPES[pan[3]]}</span>}</L>
        <L t="State (place of supply) *"><select name="state_code" value={state} onChange={(e) => setState(e.target.value)} disabled={!!info?.ok} className="input">
          {Object.entries(GST_STATES).map(([k, v]) => <option key={k} value={k}>{k} – {v}</option>)}</select>{info?.ok && <input type="hidden" name="state_code" value={state} />}</L>
        <L t={company ? 'Billing address' : 'Address'} className="sm:col-span-2"><input name="address" defaultValue={c?.address ?? ''} className="input" /></L>
        <L t="City"><input name="city" defaultValue={c?.city ?? ''} className="input" /></L>
        <L t="PIN code"><input name="pincode" defaultValue={c?.pincode ?? ''} maxLength={6} inputMode="numeric" className="input" /></L>
        {isSup && <>
          <L t="Credit days (as supplier)"><input name="credit_days" type="number" min={0} max={365} defaultValue={c?.credit_days ?? ''} className="input" placeholder="e.g. 15" /></L>
          <L t="Payment terms"><input name="payment_terms" defaultValue={c?.payment_terms ?? ''} className="input" placeholder="e.g. 15 days credit" /></L>
          <L t="Bank / UPI details (to pay them)" className="sm:col-span-2"><input name="bank_details" defaultValue={c?.bank_details ?? ''} className="input" placeholder="A/c no., IFSC or UPI ID" /></L>
        </>}
        <L t="Notes" className="sm:col-span-4"><input name="notes" defaultValue={c?.notes ?? ''} className="input" /></L>
      </div>
    </div>
  );
}
