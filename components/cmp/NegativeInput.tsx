'use client';
import { useState } from 'react';

/** Negative marks with their reason: the reason becomes required (checked before saving) as soon as marks are entered. */
export function NegativeInput({ name, reasonName, min, max, value, reason, reasons, reasonRequired, disabled }: {
  name: string; reasonName: string; min: number; max: number; value: string; reason: string; reasons: { value: string; label: string }[]; reasonRequired: boolean; disabled?: boolean;
}) {
  const [v, setV] = useState(value);
  const need = reasonRequired && Number(v) > 0;
  return (
    <>
      <label>Negative marks ({min}–{max})<input name={name} type="number" step="0.5" min={0} max={max} value={v} onChange={(e) => setV(e.target.value)} disabled={disabled} className="input !w-28" /></label>
      <label>Reason{reasonRequired ? ' (required with negative marks)' : ''}<select name={reasonName} defaultValue={reason} required={need} disabled={disabled} className={`input !w-60 ${need ? 'border-amber-400' : ''}`}>
        <option value="">—</option>{reasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
    </>
  );
}
