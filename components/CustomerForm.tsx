'use client';
import { useState } from 'react';
import { parseGstin, GST_STATES, PAN_RE, PAN_TYPES } from '@/lib/gst';
import { PAYMENT_TERMS } from '@/lib/paymentTerms';

type C = Record<string, any> | null;
type Opt = { value: string; label: string };
type Contact = { k: number; title_code?: string | null; first_name?: string; last_name?: string | null; email?: string | null; work_phone?: string | null; mobile?: string | null };
type Addr = { attention: string; address: string; address2: string; city: string; state: string; pincode: string; country: string; phone: string };

const STATES = Object.entries(GST_STATES);

function Section({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <fieldset className="rounded-lg border border-slate-200 p-3" data-section={title}>
      <legend className="px-1 text-sm font-semibold text-slate-800">{title}</legend>
      {hint && <p className="mb-2 text-xs text-slate-500">{hint}</p>}
      {children}
    </fieldset>
  );
}
const L = ({ t, children, className = '' }: { t: string; children: React.ReactNode; className?: string }) => <label className={`block ${className}`}><span className="label">{t}</span>{children}</label>;

/** Customer / supplier in sections: basic, tax, addresses, contact persons, documents, remarks. */
export function CustomerForm({ c, nextCode, asSupplier = false, currencies, languages, titles, countries, contacts, documents }: {
  c: C; nextCode: string | null; asSupplier?: boolean; currencies: Opt[]; languages: Opt[]; titles: Opt[]; countries: Opt[];
  contacts: Contact[]; documents: { id: string; file_name: string | null }[];
}) {
  const [isCust, setIsCust] = useState<boolean>(c ? c.is_customer === 'Y' : !asSupplier);
  const [isSup, setIsSup] = useState<boolean>(c ? c.is_supplier === 'Y' : asSupplier);
  const [type, setType] = useState<string>(c?.customer_type ?? 'COMPANY');
  const [company, setCompany] = useState<string>(c?.company_name ?? '');
  const [display, setDisplay] = useState<string>(c?.name ?? '');
  const [treat, setTreat] = useState<string>(c?.gst_treatment ?? 'UNREGISTERED');
  const [gstin, setGstin] = useState<string>(c?.gstin ?? '');
  const [pan, setPan] = useState<string>(c?.pan ?? '');
  const [state, setState] = useState<string>(c?.state_code ?? '33');
  const [terms, setTerms] = useState<string>(c?.payment_terms_code ?? 'DUE_ON_RECEIPT');
  const blank: Addr = { attention: '', address: '', address2: '', city: '', state: '33', pincode: '', country: 'IN', phone: '' };
  const [bill, setBill] = useState<Addr>({ attention: c?.billing_attention ?? '', address: c?.address ?? '', address2: c?.billing_address2 ?? '', city: c?.city ?? '', state: c?.billing_state ?? c?.state_code ?? '33', pincode: c?.pincode ?? '', country: c?.billing_country ?? 'IN', phone: c?.billing_phone ?? '' });
  const [ship, setShip] = useState<Addr>(c ? { attention: c.shipping_attention ?? '', address: c.shipping_address ?? '', address2: c.shipping_address2 ?? '', city: c.shipping_city ?? '', state: c.shipping_state ?? '33', pincode: c.shipping_pincode ?? '', country: c.shipping_country ?? 'IN', phone: c.shipping_phone ?? '' } : blank);
  const [people, setPeople] = useState<Contact[]>(contacts.length ? contacts : []);
  const business = type === 'COMPANY';
  const info = treat === 'REGISTERED' && gstin ? parseGstin(gstin) : null;
  const [look, setLook] = useState<{ state: 'idle' | 'busy' | 'done' | 'off' | 'error'; text?: string }>({ state: 'idle' });
  const fetchDetails = async (g: string) => {
    setLook({ state: 'busy' });
    try {
      const r = await (await fetch(`/api/gstin-lookup?gstin=${encodeURIComponent(g)}`)).json();
      if (!r.configured) return setLook({ state: 'off' });
      if (!r.ok) return setLook({ state: 'error', text: r.error });
      const legal = r.legalName ?? r.tradeName ?? '';
      setCompany(legal); setType('COMPANY');
      setDisplay((d) => (!d || d === company ? (r.tradeName || legal) : d));
      if (r.address?.line1 || r.address?.city) setBill((b) => ({ ...b, address: r.address.line1 || b.address, address2: r.address.line2 || b.address2, city: r.address.city || b.city, state: r.address.stateCode ?? b.state, pincode: r.address.pincode || b.pincode, country: 'IN' }));
      setLook({ state: 'done', text: `${legal}${r.tradeName && r.tradeName !== legal ? ` (trading as ${r.tradeName})` : ''}${r.status ? ` · ${r.status}` : ''}${r.registeredOn ? ` · registered ${r.registeredOn}` : ''}` });
    } catch { setLook({ state: 'error', text: 'The GST lookup could not be reached' }); }
  };
  const onGstin = (v: string) => {
    const g = v.toUpperCase().replace(/\s/g, '');
    setGstin(g);
    const p = parseGstin(g);
    if (p.ok) { setPan(p.pan); setState(p.stateCode); if (!p.isIndividual) setType('COMPANY'); if (g !== c?.gstin) fetchDetails(g); }
    else setLook({ state: 'idle' });
  };
  const panBad = pan && !PAN_RE.test(pan);
  const addr = (prefix: 'billing' | 'shipping', a: Addr, set: (x: Addr) => void) => (
    <div className="grid gap-2 sm:grid-cols-2" data-address={prefix}>
      <L t="Attention" className="sm:col-span-2"><input name={`${prefix}_attention`} value={a.attention} onChange={(e) => set({ ...a, attention: e.target.value })} className="input" /></L>
      <L t="Address line 1" className="sm:col-span-2"><input name={`${prefix}_address`} value={a.address} onChange={(e) => set({ ...a, address: e.target.value })} className="input" /></L>
      <L t="Address line 2" className="sm:col-span-2"><input name={`${prefix}_address2`} value={a.address2} onChange={(e) => set({ ...a, address2: e.target.value })} className="input" /></L>
      <L t="City"><input name={`${prefix}_city`} value={a.city} onChange={(e) => set({ ...a, city: e.target.value })} className="input" /></L>
      <L t="State"><select name={`${prefix}_state`} value={a.state} onChange={(e) => set({ ...a, state: e.target.value })} className="input">{STATES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></L>
      <L t="PIN code"><input name={`${prefix}_pincode`} value={a.pincode} onChange={(e) => set({ ...a, pincode: e.target.value })} maxLength={10} className="input" /></L>
      <L t="Country"><select name={`${prefix}_country`} value={a.country} onChange={(e) => set({ ...a, country: e.target.value })} className="input">{countries.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></L>
      <L t="Phone" className="sm:col-span-2"><input name={`${prefix}_phone`} value={a.phone} onChange={(e) => set({ ...a, phone: e.target.value })} className="input" /></L>
    </div>
  );
  return (
    <div className="space-y-4">
      <Section title="Customer Basic Details">
        <div className="mb-3 flex flex-wrap items-center gap-4 rounded-md bg-slate-50 p-2 text-sm" data-roles>
          <span className="font-semibold">This party is</span>
          <label className="flex items-center gap-1.5"><input type="checkbox" name="is_customer" value="Y" checked={isCust} onChange={(e) => setIsCust(e.target.checked)} /> a customer (we sell to them)</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" name="is_supplier" value="Y" checked={isSup} onChange={(e) => setIsSup(e.target.checked)} /> a supplier (we buy from them)</label>
          {!isCust && !isSup && <span className="text-red-700">Tick at least one</span>}
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-2"><span className="label">Customer Type *</span>
            <div className="flex gap-2" role="radiogroup" aria-label="Customer type">
              {[['COMPANY', 'Business'], ['INDIVIDUAL', 'Individual']].map(([v, l]) => (
                <label key={v} className={`cursor-pointer rounded-full border px-4 py-1.5 text-sm ${type === v ? 'border-sky-600 bg-sky-50 font-semibold text-sky-800' : 'border-slate-300'}`}>
                  <input type="radio" name="customer_type" value={v} checked={type === v} onChange={() => setType(v)} className="sr-only" />{l}</label>))}
            </div></div>
          <L t="Code">{c ? <input value={c.code} readOnly className="input bg-slate-50 font-mono" /> : nextCode ? <input value={nextCode} readOnly aria-label="Next customer code" className="input bg-slate-50 font-mono" /> : <input name="code" required className="input uppercase" />}</L>
          <L t="Active"><select name="active_flag" defaultValue={c?.active_flag ?? 'Y'} className="input"><option value="Y">Yes</option><option value="N">No</option></select></L>
          {business && <L t="Company Name" className="sm:col-span-2"><input name="company_name" value={company} onChange={(e) => { setCompany(e.target.value); if (!display || display === company) setDisplay(e.target.value); }} className="input" placeholder="Registered / legal name" /></L>}
          <L t="Display Name *" className="sm:col-span-2"><input name="name" value={display} onChange={(e) => setDisplay(e.target.value)} required className="input" placeholder="Name shown on sales and bills" /></L>
          <L t="Currency"><select name="currency_code" defaultValue={c?.currency_code ?? 'INR'} className="input">{currencies.map((o) => <option key={o.value} value={o.value}>{o.value} – {o.label}</option>)}</select></L>
          <L t="Email Address"><input name="email" type="email" defaultValue={c?.email ?? ''} className="input" /></L>
          <L t={business ? 'Company Phone' : 'Phone'}><input name="phone" defaultValue={c?.phone ?? ''} inputMode="tel" className="input" /></L>
          <L t="Customer Language"><select name="language_code" defaultValue={c?.language_code ?? 'EN'} className="input">{languages.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></L>
        </div>
      </Section>

      <Section title="Tax Details">
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-4"><span className="label">GST Treatment *</span>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="GST treatment">
              {[['REGISTERED', 'Registered business (has GSTIN)'], ['UNREGISTERED', 'Unregistered business / consumer'], ['OVERSEAS', 'Overseas (outside India)']].map(([v, l]) => (
                <label key={v} className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm ${treat === v ? 'border-sky-600 bg-sky-50 font-semibold text-sky-800' : 'border-slate-300'}`}>
                  <input type="radio" name="gst_treatment" value={v} checked={treat === v} onChange={() => { setTreat(v); if (v === 'OVERSEAS') setState('96'); else if (state === '96') setState('33'); }} className="sr-only" />{l}</label>))}
            </div></div>
          {treat === 'REGISTERED' && <>
            <L t="GSTIN *"><input name="gstin" value={gstin} onChange={(e) => onGstin(e.target.value)} maxLength={15} required className="input font-mono uppercase" placeholder="15 characters" /></L>
            <div className="text-sm sm:col-span-3 sm:pt-6" data-gstin-result>
              {!gstin ? <span className="text-slate-500">Type the GSTIN – the state, PAN and constitution are read from it.</span>
                : info?.ok ? <span className="text-green-800">✓ Valid GSTIN · <b>{info.state}</b> ({info.stateCode}) · PAN {info.pan} · {info.constitution}</span>
                : <span className="text-red-700">✗ {info && !info.ok ? info.error : ''}</span>}
              <div className="text-xs" data-gst-lookup={look.state}>
                {look.state === 'busy' && <span className="text-slate-500">Looking up the registered name…</span>}
                {look.state === 'done' && <span className="text-green-800">From GST records: <b>{look.text}</b> – company name{bill.address ? ' and billing address' : ''} filled in.</span>}
                {look.state === 'error' && <span className="text-amber-700">GST records: {look.text}. Enter the name yourself.</span>}
                {look.state === 'off' && <span className="text-slate-500">Automatic name lookup is not set up (Configuration › Enterprise › GST Number Lookup) – enter the company name from the GST certificate.</span>}
              </div>
            </div>
          </>}
          <L t="Place of Supply *"><select name="state_code" value={state} onChange={(e) => setState(e.target.value)} disabled={!!info?.ok || treat === 'OVERSEAS'} required className="input">
            {STATES.filter(([k]) => treat === 'OVERSEAS' ? k === '96' : k !== '96').map(([k, v]) => <option key={k} value={k}>{k} – {v}</option>)}</select>
            {(info?.ok || treat === 'OVERSEAS') && <input type="hidden" name="state_code" value={state} />}</L>
          <L t="PAN"><input name="pan" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} maxLength={10} readOnly={!!info?.ok} className={`input font-mono uppercase ${info?.ok ? 'bg-slate-50' : ''}`} />
            {panBad && <span className="text-xs text-red-700">PAN is 10 characters, e.g. ABCDE1234F</span>}{pan && !panBad && <span className="text-xs text-slate-500">{PAN_TYPES[pan[3]]}</span>}</L>
          <div><span className="label">Tax Preference *</span>
            <div className="flex gap-3 pt-1.5 text-sm">{[['TAXABLE', 'Taxable'], ['EXEMPT', 'Tax exempt']].map(([v, l]) => <label key={v} className="flex items-center gap-1"><input type="radio" name="tax_preference" value={v} defaultChecked={(c?.tax_preference ?? 'TAXABLE') === v} required /> {l}</label>)}</div></div>
          <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" name="gst_tds_flag" value="Y" defaultChecked={c?.gst_tds_flag === 'Y'} /> GST TDS applies</label>
          <L t="Payment Terms"><select name="payment_terms_code" value={terms} onChange={(e) => setTerms(e.target.value)} className="input">{PAYMENT_TERMS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></L>
          {terms === 'NET' && <L t="Net days *"><input name="credit_days" type="number" min={1} max={365} defaultValue={c?.credit_days ?? 15} required className="input" /></L>}
          {isSup && <L t="Bank / UPI details (to pay them)" className="sm:col-span-2"><input name="bank_details" defaultValue={c?.bank_details ?? ''} className="input" placeholder="A/c no., IFSC or UPI ID" /></L>}
          <div className="sm:col-span-4"><span className="label">Documents</span>
            {documents.length > 0 && <ul className="mb-1 space-y-0.5 text-sm">{documents.map((d) => (
              <li key={d.id} className="flex items-center gap-2"><a className="link" href={`/api/customer-document/${d.id}`} target="_blank">📎 {d.file_name ?? 'document'}</a>
                <label className="flex items-center gap-1 text-xs text-red-700"><input type="checkbox" name="del_doc" value={d.id} /> remove</label></li>))}</ul>}
            <input type="file" name="docs" multiple accept="image/*,application/pdf" className="input" />
            <span className="text-xs text-slate-500">GST certificate, PAN card, agreements – photos or PDFs, several at once</span></div>
        </div>
      </Section>

      <Section title="Address Details" hint="Both are optional.">
        <div className="grid gap-4 lg:grid-cols-2">
          <div><h3 className="mb-1 text-sm font-semibold">Billing Address</h3>{addr('billing', bill, setBill)}</div>
          <div><div className="mb-1 flex items-center justify-between"><h3 className="text-sm font-semibold">Shipping Address</h3>
            <button type="button" className="btn btn-sm" onClick={() => setShip({ ...bill })}>Copy billing address</button></div>{addr('shipping', ship, setShip)}</div>
        </div>
      </Section>

      <Section title="Contact Persons" hint="Add as many contact persons (SPOCs) as needed.">
        <div className="space-y-2">{people.map((p, i) => (
          <div key={p.k} className="grid items-end gap-2 sm:grid-cols-12" data-contact>
            <L t="Title" className="sm:col-span-1"><select name="c_title" defaultValue={p.title_code ?? ''} className="input"><option value="">—</option>{titles.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></L>
            <L t="First Name *" className="sm:col-span-2"><input name="c_first" defaultValue={p.first_name ?? ''} required className="input" aria-label={`Contact ${i + 1} first name`} /></L>
            <L t="Last Name" className="sm:col-span-2"><input name="c_last" defaultValue={p.last_name ?? ''} className="input" /></L>
            <L t="Email Address" className="sm:col-span-3"><input name="c_email" type="email" defaultValue={p.email ?? ''} className="input" /></L>
            <L t="Work Phone" className="sm:col-span-2"><input name="c_work" defaultValue={p.work_phone ?? ''} className="input" /></L>
            <L t="Mobile" className="sm:col-span-1"><input name="c_mobile" defaultValue={p.mobile ?? ''} className="input" /></L>
            <div className="sm:col-span-1"><button type="button" className="btn btn-sm" aria-label="Remove contact" onClick={() => setPeople(people.filter((x) => x.k !== p.k))}>✕</button></div>
          </div>))}</div>
        <button type="button" className="btn btn-sm mt-2" onClick={() => setPeople([...people, { k: Date.now() }])}>+ Add contact person</button>
      </Section>

      <Section title="Remarks">
        <textarea name="notes" defaultValue={c?.notes ?? ''} rows={2} className="input" placeholder="Internal notes" />
      </Section>
    </div>
  );
}
