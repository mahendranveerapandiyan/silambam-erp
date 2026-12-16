import { Back, Field } from '@/components/ui';
import { ShowFor } from '@/components/client';
import { COMP_TYPES } from '@/lib/competitions';
import type { Row } from '@/lib/db';
import { StepButtons } from '@/components/cmp/Train';
import { saveCompDetails } from './actions';

/** Step 1 – competition details (also used to create a competition). */
export function DetailsForm({ c, sports, levels, teams, chosenTeams, back }: { c: Row | null; sports: Row[]; levels: Row[]; teams: Row[]; chosenTeams: string[]; back: string }) {
  return (
    <form action={saveCompDetails.bind(null, c ? String(c.id) : null)} className="card grid gap-3 sm:grid-cols-4" data-step="1">
      <Back to={back} />
      <Field label="Competition name *" className="sm:col-span-2"><input name="name" required defaultValue={c?.name} className="input" placeholder="e.g. Inter-School Silambam Meet 2027" /></Field>
      <Field label="Code" help={c ? undefined : 'Left empty: CMP-<year>-<no.>'}><input name="code" defaultValue={c?.code} disabled={!!c} className="input" /></Field>
      <Field label="Sport *"><select name="sport_id" defaultValue={c?.sport_id ?? sports[0]?.id} className="input">{sports.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <Field label="Competition type *"><select name="competition_type" defaultValue={c?.competition_type ?? 'INDIVIDUAL'} className="input">{COMP_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <ShowFor select="competition_type" />
      <Field label="Competition level *"><select name="level_id" defaultValue={c?.level_id ?? levels[0]?.id} className="input">{levels.map((l) => <option key={l.id} value={l.id}>{l.level_no} · {l.name}{sports.length > 1 ? ` (${sports.find((s) => String(s.id) === String(l.sport_id))?.name})` : ''}</option>)}</select></Field>
      <Field label="Competition date *"><input type="date" name="start_date" required defaultValue={c?.start_date} className="input" /></Field>
      <Field label="Last day (if more than one day)"><input type="date" name="end_date" defaultValue={c?.end_date !== c?.start_date ? c?.end_date : ''} className="input" /></Field>
      <Field label="Venue" className="sm:col-span-2"><input name="venue" defaultValue={c?.venue ?? ''} className="input" /></Field>
      <Field label="Description" className="sm:col-span-2"><input name="description" defaultValue={c?.description ?? ''} className="input" /></Field>
      <div className="sm:col-span-4" data-show-for-competition_type="TEAM">
        <div className="label mb-1">Teams taking part *</div>
        <div className="flex flex-wrap gap-3 text-sm">{teams.map((t) => <label key={t.id} className="flex items-center gap-1"><input type="checkbox" name="team_ids" value={t.id} defaultChecked={chosenTeams.includes(String(t.id))} />{t.name}</label>)}</div>
        {!teams.length && <p className="text-sm text-amber-700">No teams yet – add them under Competitions › Sports, Arenas &amp; Teams.</p>}
      </div>
      {c ? <StepButtons /> : <div className="sm:col-span-4"><button className="btn btn-primary">Create &amp; continue →</button></div>}
    </form>
  );
}
