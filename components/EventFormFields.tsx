import type { Row } from '@/lib/db';
import { MultiPick } from './MultiPick';
import { Field } from './ui';

type Opt = { value: string; label: string };

/** Fields of a calendar entry (new / edit). */
export function EventFormFields({ ev, types, targets, chosen = [], allAccess, today, extra }: { ev?: Row | null; types: Opt[]; targets: Opt[]; chosen?: string[]; allAccess: boolean; today: string; extra?: React.ReactNode }) {
  const t = (x: unknown) => (x ? String(x).slice(0, 5) : '');
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Title *" className="sm:col-span-2"><input name="title" defaultValue={ev?.title ?? ''} required className="input" placeholder="e.g. Pongal holiday, Annual Day" /></Field>
        <Field label="Type *"><select name="event_type_code" defaultValue={ev?.event_type_code ?? 'HOLIDAY'} required className="input">{types.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
        <Field label="Location"><input name="location" defaultValue={ev?.location ?? ''} className="input" placeholder="Optional" /></Field>
        <Field label="From *"><input type="date" name="start_date" defaultValue={ev?.start_date ?? today} required className="input" /></Field>
        <Field label="To" help="Leave as the From date for one day"><input type="date" name="end_date" defaultValue={ev && ev.end_date !== ev.start_date ? ev.end_date : ''} className="input" /></Field>
        <Field label="Start time" help="Empty = all day"><input type="time" name="start_time" defaultValue={t(ev?.start_time)} className="input" /></Field>
        <Field label="End time"><input type="time" name="end_time" defaultValue={t(ev?.end_time)} className="input" /></Field>
        <Field label="Description / instructions" className="sm:col-span-4"><textarea name="description" rows={3} defaultValue={ev?.description ?? ''} className="input" /></Field>
        {extra}
      </div>
      <div data-targets>
        <span className="label">{allAccess ? 'Who is it for?' : 'Who is it for? *'}</span>
        <MultiPick name="targets" options={targets} initial={chosen} emptyText={allAccess ? 'None chosen – the whole school' : 'Tick one or more of your classes'} />
        <span className="mt-0.5 block text-xs text-gray-500">{allAccess ? 'Leave empty for the whole school, or choose business units, branches, classes or sections. Staff of that part of the school (for a class: its incharges), its students and their parents are told.' : 'Your classes / sections. Their incharges, students and parents are told.'}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <fieldset className="rounded-md border border-slate-200 p-3 text-sm"><legend className="label px-1">Notify</legend>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-1"><input type="checkbox" name="notify_staff" value="Y" defaultChecked={(ev?.notify_staff ?? 'Y') === 'Y'} /> Staff</label>
            <label className="flex items-center gap-1"><input type="checkbox" name="notify_students" value="Y" defaultChecked={(ev?.notify_students ?? 'Y') === 'Y'} /> Students</label>
            <label className="flex items-center gap-1"><input type="checkbox" name="notify_parents" value="Y" defaultChecked={(ev?.notify_parents ?? 'Y') === 'Y'} /> Parents</label>
          </div>
          <label className="mt-2 flex items-center gap-2"><input type="checkbox" name="send_now" value="Y" defaultChecked /> {ev ? 'Tell them about this change now' : 'Tell them now'}</label>
        </fieldset>
        <Field label="Reminder"><select name="remind_days_before" defaultValue={String(ev?.remind_days_before ?? 1)} className="input">
          <option value="0">No reminder</option><option value="1">1 day before</option><option value="2">2 days before</option><option value="3">3 days before</option><option value="7">1 week before</option></select></Field>
      </div>
    </div>
  );
}
