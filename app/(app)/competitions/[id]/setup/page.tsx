import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate, money, todayISO, addDays } from '@/lib/util';
import { sportsOf } from '@/lib/competitions';
import { STEPS, loadCompetition, compCategories, ruleNamer } from '@/lib/cmpCompetition';
import { BYE_SYSTEMS, DRAW_METHODS, label3, processLabel } from '@/lib/cmpConfig';
import { PageHeader, Flash, Back, Field, Badge, Empty, type SP, s } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { Train, StepButtons } from '@/components/cmp/Train';
import type { Rule } from '@/lib/tournament';
import { DetailsForm } from '../../DetailsForm';
import { saveCompArenas, saveCompCategories, saveCompFormat, saveCompFees, saveCompDates, publishCompetition, deleteCompetition } from '../../actions';

/** Competition setup – a train of seven stops. */
export default async function CompetitionSetup({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_COMPETITION_PRV', 'WRITE');
  const { id } = await params;
  const sp = await searchParams;
  const c = await loadCompetition(id, u.enterpriseId);
  if (!c) notFound();
  const reached = Number(c.setup_step);
  const step = Math.min(Math.max(Number(s(sp.step) ?? reached), 1), Math.min(reached, 7));
  const back = `/competitions/${id}/setup?step=${step}`;
  const cats = await compCategories(c);
  const arenas = await sql`select ca.id ca_id, a.* from cmp_arena a left join cmp_competition_arena ca on ca.arena_id = a.id and ca.competition_id = ${id}
    where a.enterprise_id = ${u.enterpriseId} and a.sport_id = ${c.sport_id} and (a.active_flag = 'Y' or ca.id is not null) order by a.name`;
  const chosenArenas = arenas.filter((a) => a.ca_id);
  const templates = await sql`select id, name, process_code from cmp_eval_template where enterprise_id = ${u.enterpriseId} and sport_id = ${c.sport_id} and active_flag = 'Y' order by name`;
  const ttypes = await sql`select id, name from cmp_tournament_type where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' order by seeded_flag desc, name`;

  let body: React.ReactNode = null;
  if (step === 1) {
    const sports = await sportsOf(u.enterpriseId);
    const levels = await sql`select l.* from cmp_level l join cmp_sport s on s.id = l.sport_id where s.enterprise_id = ${u.enterpriseId} and l.active_flag = 'Y' order by s.name, l.level_no`;
    const teams = await sql`select * from cmp_team where enterprise_id = ${u.enterpriseId} and sport_id = ${c.sport_id} and active_flag = 'Y' order by name`;
    const chosen = (await sql`select team_id from cmp_competition_team where competition_id = ${id}`).map((r) => String(r.team_id));
    body = <DetailsForm c={c} sports={sports} levels={levels} teams={teams} chosenTeams={chosen} back={back} />;
  } else if (step === 2) {
    const staff = await sql`select distinct a.person_id, trim(concat_ws(' ', pf.first_name, pf.last_name)) name, a.assignment_number from assignment a
      join assignment_f af on af.id = a.id and ${todayISO()}::date between af.effective_start_date and af.effective_end_date
      join assignment_status_f st on st.id = af.assignment_status_id and ${todayISO()}::date between st.effective_start_date and st.effective_end_date and st.system_status_code = 'ACTIVE'
      join lateral (select * from person_f x where x.id = a.person_id order by effective_start_date desc limit 1) pf on true
      where a.enterprise_id = ${u.enterpriseId} and a.assignment_type = 'STAFF' order by name`;
    const assigned = await sql`select s.*, ca.arena_id from cmp_arena_staff s join cmp_competition_arena ca on ca.id = s.competition_arena_id where ca.competition_id = ${id}`;
    body = (
      <form action={saveCompArenas.bind(null, id)} className="card space-y-3" data-step="2">
        <Back to={back} />
        <p className="text-sm text-slate-500">Tick the arenas used. Each arena gets an incharge and staff – they score the bouts and skills of the categories played there.</p>
        {!arenas.length && <Empty>No arenas for {c.sport_name} yet – add them under Competitions › Sports, Arenas &amp; Teams.</Empty>}
        {arenas.map((a) => {
          const mine = assigned.filter((x) => String(x.arena_id) === String(a.id));
          return (
            <div key={a.id} className="grid gap-3 rounded border border-slate-200 p-3 sm:grid-cols-[200px_1fr_2fr]" data-arena={a.name}>
              <label className="flex items-center gap-2 font-medium"><input type="checkbox" name="arena_ids" value={a.id} defaultChecked={!!a.ca_id} />{a.name}<span className="text-xs font-normal text-slate-500">{a.location}</span></label>
              <label className="text-sm">Incharge<select name={`incharge_${a.id}`} defaultValue={mine.find((x) => x.role_code === 'INCHARGE')?.person_id ?? ''} className="input"><option value="">—</option>{staff.map((p) => <option key={p.person_id} value={p.person_id}>{p.name} ({p.assignment_number})</option>)}</select></label>
              <label className="text-sm">Staff (hold Ctrl / ⌘ to pick several)<select multiple name={`staff_${a.id}`} defaultValue={mine.filter((x) => x.role_code === 'STAFF').map((x) => String(x.person_id))} className="input h-24">{staff.map((p) => <option key={p.person_id} value={p.person_id}>{p.name}</option>)}</select></label>
            </div>
          );
        })}
        <StepButtons />
      </form>
    );
  } else if (step === 3) {
    const all = await sql`select k.*, l.level_no, l.name level_name from cmp_category k left join cmp_level l on l.id = k.level_id
      where k.enterprise_id = ${u.enterpriseId} and k.sport_id = ${c.sport_id} and k.competition_type = ${c.competition_type} and k.active_flag = 'Y' order by (k.level_id = ${c.level_id}) desc, l.level_no, k.name`;
    const rules = all.length ? await sql`select * from cmp_category_rule where category_id in ${sql(all.map((k) => k.id))}` : [];
    const describe = await ruleNamer(u.enterpriseId);
    const opt = (list: { id: unknown; name: string }[], name: string, v: unknown, dflt: string) => (
      <select name={name} defaultValue={v ? String(v) : ''} className="input !py-1 text-sm"><option value="">{dflt}</option>{list.map((x) => <option key={String(x.id)} value={String(x.id)}>{x.name}</option>)}</select>);
    body = (
      <form action={saveCompCategories.bind(null, id)} className="card space-y-3" data-step="3">
        <Back to={back} />
        <p className="text-sm text-slate-500">Tick the categories of this competition ({c.competition_type === 'TEAM' ? 'team' : 'individual'} categories of {c.sport_name}; level {c.level_no} first). Arena, template, tournament type, bye, fight order and fee can differ per category – leave “as competition” to use the defaults of the next steps.</p>
        <div className="overflow-x-auto">
          <table className="tbl"><thead><tr><th /><th>Category</th><th>Who may enter</th><th>Arena</th><th>Evaluation template</th><th>Tournament type</th><th>Bye</th><th>Fight order</th><th>Fee</th></tr></thead>
            <tbody>{all.map((k) => {
              const cc = cats.find((x) => String(x.category_id) === String(k.id));
              return (
                <tr key={k.id} data-cat={k.name}>
                  <td><input type="checkbox" name="category_ids" value={k.id} defaultChecked={!!cc} /></td>
                  <td className="font-medium">{k.name}<div className="text-xs text-slate-500">Level {k.level_no} · {k.level_name}</div></td>
                  <td className="text-xs">{k.competition_type === 'TEAM' ? `${k.min_teams}–${k.max_teams} teams` : rules.filter((r) => String(r.category_id) === String(k.id)).map((r) => describe(r as unknown as Rule)).join(' and ') || 'everyone'}</td>
                  <td>{opt(chosenArenas.map((a) => ({ id: a.ca_id, name: a.name })), `arena_${k.id}`, cc?.competition_arena_id, '—')}</td>
                  <td>{opt(templates.map((t) => ({ id: t.id, name: `${t.name} (${processLabel(t.process_code)})` })), `template_${k.id}`, cc?.eval_template_id, 'as competition')}</td>
                  <td>{opt(ttypes as any, `ttype_${k.id}`, cc?.tournament_type_id, 'as competition')}</td>
                  <td>{opt(BYE_SYSTEMS.map(([v, l]) => ({ id: v, name: l })), `bye_${k.id}`, cc?.bye_system, 'as competition')}</td>
                  <td>{opt(DRAW_METHODS.map(([v, l]) => ({ id: v, name: l })), `draw_${k.id}`, cc?.draw_method, 'as competition')}</td>
                  <td className="w-24"><input name={`fee_${k.id}`} type="number" min={0} step="0.01" defaultValue={cc?.fee_amount ?? ''} placeholder="as comp." className="input !py-1 text-sm" /></td>
                </tr>
              );
            })}</tbody></table>
        </div>
        {!all.length && <Empty>No {c.competition_type === 'TEAM' ? 'team' : 'individual'} categories for {c.sport_name} – add them under Competitions › Competition Categories.</Empty>}
        <StepButtons />
      </form>
    );
  } else if (step === 4) {
    body = (
      <form action={saveCompFormat.bind(null, id)} className="card grid gap-3 sm:grid-cols-2" data-step="4">
        <Back to={back} />
        <Field label="Tournament type *" help="Knockout, points table or combined levels (Competitions › Tournament Types)"><select name="tournament_type_id" defaultValue={c.tournament_type_id ?? ''} className="input"><option value="">—</option>{ttypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="Evaluation template *"><select name="eval_template_id" defaultValue={c.eval_template_id ?? ''} className="input"><option value="">—</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({processLabel(t.process_code)})</option>)}</select></Field>
        <Field label="Bye system *"><select name="bye_system" defaultValue={c.bye_system} className="input">{BYE_SYSTEMS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Fight order (competition method) *"><select name="draw_method" defaultValue={c.draw_method} className="input">{DRAW_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <div className="text-xs text-slate-500 sm:col-span-2">{BYE_SYSTEMS.map(([, l, d]) => <div key={l}><b>{l}:</b> {d}</div>)}{DRAW_METHODS.map(([, l, d]) => <div key={l}><b>{l}:</b> {d}</div>)}</div>
        <p className="text-sm text-slate-500 sm:col-span-2">These apply to every category unless the category says otherwise (previous step).</p>
        <StepButtons />
      </form>
    );
  } else if (step === 5) {
    body = (
      <form action={saveCompFees.bind(null, id)} className="card grid gap-3 sm:grid-cols-3" data-step="5">
        <Back to={back} />
        <Field label="Fee per participant (₹)" help="Empty or 0 = no fee. A category can have its own fee (step 3). In team events each member pays."><input name="fee_amount" type="number" min={0} step="0.01" defaultValue={c.fee_amount ?? ''} className="input" /></Field>
        <Field label="Fee due on" help="Default: 3 days before the competition"><input name="fee_due_date" type="date" defaultValue={c.fee_due_date ?? ''} className="input" /></Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="fee_portal" value="Y" defaultChecked={c.fee_portal_flag !== 'N'} /> Show the competition fee to students and parents in their login (untick: only masters and the office see it – masters mark it paid or ask for an exception)</label>
        <p className="text-sm text-slate-500 sm:col-span-3">When a master registers a student, the fee (“Competition Fee”) is added to the student&apos;s fee page; withdrawing the student cancels it if it is not paid yet.</p>
        <StepButtons />
      </form>
    );
  } else if (step === 6) {
    const today = todayISO();
    body = (
      <form action={saveCompDates.bind(null, id)} className="card grid gap-3 sm:grid-cols-3" data-step="6">
        <Back to={back} />
        <Field label="Open for registration from *"><input name="registration_open" type="date" defaultValue={c.registration_open ?? today} className="input" /></Field>
        <Field label="Last date for registration *"><input name="registration_close" type="date" defaultValue={c.registration_close ?? addDays(c.start_date, -5)} className="input" /></Field>
        <Field label="Cut-off for changes" help="After this masters cannot add or withdraw students (organisers still can)"><input name="action_cutoff" type="date" defaultValue={c.action_cutoff ?? ''} className="input" /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="notify_staff" value="Y" defaultChecked={c.notify_staff === 'Y'} /> Notify staff (masters and arena staff) when published</label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="notify_students" value="Y" defaultChecked={c.notify_students === 'Y'} /> Notify students (and parents) who fit a category when published</label>
        <p className="text-xs text-slate-500 sm:col-span-3">The wording of these notifications can be changed in Configuration › Notification Messages (Competitions).</p>
        <StepButtons />
      </form>
    );
  } else {
    const [arenaStaff] = await sql`select count(*)::int n from cmp_arena_staff s join cmp_competition_arena ca on ca.id = s.competition_arena_id where ca.competition_id = ${id}`;
    const teams = await sql`select t.name from cmp_competition_team ct join cmp_team t on t.id = ct.team_id where ct.competition_id = ${id} order by t.name`;
    const Row2 = ({ l, v, ok = true }: { l: string; v: React.ReactNode; ok?: boolean }) => <tr><td className="w-56 font-medium">{l}</td><td>{v}</td><td>{ok ? <Badge color="green">OK</Badge> : <Badge color="red">Missing</Badge>}</td></tr>;
    body = (
      <div className="space-y-4" data-step="7">
        <div className="card"><table className="tbl"><tbody>
          <Row2 l="Competition" v={<>{c.name} ({c.code}) · {c.sport_name} · {c.competition_type === 'TEAM' ? 'Team' : 'Individual'} · Level {c.level_no} {c.level_name}</>} />
          <Row2 l="Date & venue" v={<>{fmtDate(c.start_date)}{c.end_date !== c.start_date ? ` – ${fmtDate(c.end_date)}` : ''} · {c.venue ?? '—'}</>} />
          {c.competition_type === 'TEAM' && <Row2 l="Teams" v={teams.map((t) => t.name).join(', ') || '—'} ok={teams.length >= 2} />}
          <Row2 l="Arenas" v={<>{chosenArenas.map((a) => a.name).join(', ') || '—'} · {arenaStaff.n} staff assigned</>} ok={chosenArenas.length > 0} />
          <Row2 l="Categories" v={cats.map((k) => k.name).join(', ') || '—'} ok={cats.length > 0} />
          <Row2 l="Format" v={<>{c.tournament_type_name ?? '—'} · bye: {label3(BYE_SYSTEMS, c.bye_system)} · order: {label3(DRAW_METHODS, c.draw_method)}</>} ok={!!c.tournament_type_id} />
          <Row2 l="Evaluation" v={c.template_name ? `${c.template_name} (${processLabel(c.process_code)})` : '—'} ok={cats.every((k) => k.template_id)} />
          <Row2 l="Fee" v={c.fee_amount ? `${money(c.fee_amount)} per participant${c.fee_due_date ? `, due ${fmtDate(c.fee_due_date)}` : ''}` : 'No fee (unless a category has one)'} />
          <Row2 l="Registration" v={c.registration_open ? <>{fmtDate(c.registration_open)} to {fmtDate(c.registration_close)}{c.action_cutoff ? ` · changes until ${fmtDate(c.action_cutoff)}` : ''}</> : '—'} ok={!!c.registration_open} />
          <Row2 l="Notifications" v={[c.notify_staff === 'Y' && 'staff', c.notify_students === 'Y' && 'students & parents'].filter(Boolean).join(', ') || 'none'} />
        </tbody></table></div>
        <div className="flex flex-wrap gap-2">
          {c.status_code === 'DRAFT' ? <form action={publishCompetition.bind(null, id)}><Back to={back} /><ConfirmButton className="btn btn-primary" message={`Publish ${c.name}? Masters will be able to register their students.`}>Publish competition</ConfirmButton></form>
            : <Link href={`/competitions/${id}`} className="btn btn-primary">Open the competition</Link>}
          {c.status_code === 'DRAFT' && <form action={deleteCompetition.bind(null, id)}><Back to={back} /><ConfirmButton className="btn text-red-700" message={`Delete the draft ${c.name}?`}>Delete draft</ConfirmButton></form>}
        </div>
      </div>
    );
  }
  return (
    <div className="max-w-7xl">
      <PageHeader title={c.name} subtitle={<>{c.code} · {c.sport_name} · {fmtDate(c.start_date)} · <Badge color={c.status_code === 'DRAFT' ? 'gray' : 'green'}>{c.status_code}</Badge></>}
        actions={<><Link href={`/competitions/${id}`} className="btn">Competition</Link><Link href="/competitions" className="btn">All competitions</Link></>} />
      <Flash sp={sp} />
      <Train steps={STEPS} step={step} reached={reached} href={(n) => `/competitions/${id}/setup?step=${n}`} />
      {c.status_code !== 'DRAFT' && step < 7 && <p className="mb-3 rounded bg-amber-50 p-2 text-sm text-amber-800">This competition is published – changes apply at once (registered students keep their entries).</p>}
      {body}
    </div>
  );
}
