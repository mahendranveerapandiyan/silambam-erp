'use client';
import { useState } from 'react';

type Opt = { value: string; label: string };
type FieldDef = { code: string; label: string; kind: 'number' | 'code' };
type Rule = { field_code: string; operator: string; value: string };

/** Category rules: field, condition and value(s); code fields pick from their list. Posts rule_field_N / rule_op_N / rule_value_N. */
export function RuleRows({ fields, operators, options, initial }: { fields: FieldDef[]; operators: [string, string][]; options: Record<string, Opt[]>; initial: Rule[] }) {
  const [rows, setRows] = useState<Rule[]>(initial.length ? initial : [{ field_code: 'AGE', operator: 'LT', value: '' }]);
  const set = (i: number, p: Partial<Rule>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div className="space-y-2" data-rules>
      {rows.map((r, i) => {
        const f = fields.find((x) => x.code === r.field_code);
        const ops = f?.kind === 'code' ? operators.filter(([k]) => ['EQ', 'NE', 'IN'].includes(k)) : operators.filter(([k]) => k !== 'IN');
        const opts = options[r.field_code] ?? [];
        const vals = r.value.split(',').filter(Boolean);
        return (
          <div key={i} className="grid grid-cols-[1fr_150px_1fr_32px] items-start gap-2">
            <select name={`rule_field_${i}`} className="input" value={r.field_code} onChange={(e) => set(i, { field_code: e.target.value, value: '', operator: fields.find((x) => x.code === e.target.value)?.kind === 'code' ? 'EQ' : 'LT' })}>
              <option value="">— remove —</option>{fields.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}</select>
            <select name={`rule_op_${i}`} className="input" value={r.operator} onChange={(e) => set(i, { operator: e.target.value })}>{ops.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            {f?.kind === 'code' ? (
              r.operator === 'IN'
                ? <select multiple className="input h-24" value={vals} onChange={(e) => set(i, { value: [...e.target.selectedOptions].map((o) => o.value).join(',') })}>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                : <select className="input" value={r.value} onChange={(e) => set(i, { value: e.target.value })}><option value="">— choose —</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            ) : (
              <input className="input" value={r.value} onChange={(e) => set(i, { value: e.target.value })} placeholder={r.operator === 'BETWEEN' ? 'e.g. 8,10' : 'e.g. 7'} />
            )}
            <input type="hidden" name={`rule_value_${i}`} value={r.value} />
            <button type="button" className="btn btn-sm" title="Remove rule" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>×</button>
          </div>
        );
      })}
      {rows.length < 12 && <button type="button" className="btn btn-sm" onClick={() => setRows((x) => [...x, { field_code: 'GENDER', operator: 'EQ', value: '' }])}>+ Rule</button>}
      <p className="text-xs text-slate-500">A student must meet every rule. Examples: Gender is Male and Age below 7 · Age between 8,10 · Competition Category is School.</p>
    </div>
  );
}
