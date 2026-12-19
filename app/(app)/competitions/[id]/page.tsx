import Link from 'next/link';
import { assertCompetitionAccess } from '@/lib/cmpCompetition';
import { notFound, redirect } from 'next/navigation';
import { requirePriv, can } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fmtDate, money } from '@/lib/util';
import { loadCompetition, compCategories } from '@/lib/cmpCompetition';
import { BYE_SYSTEMS, DRAW_METHODS, label3, processLabel, fmtScore } from '@/lib/cmpConfig';
import { PageHeader, Flash, Back, Badge, Tabs, type SP, s, here } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { EntriesTab } from './EntriesTab';
import { GuestFees } from './GuestFees';
import { PointsTab } from './PointsTab';
import { FeesTab } from './FeesTab';
import { unpublishCompetition } from '../actions';

const COLOR: Record<string, string> = { DRAFT: 'gray', PUBLISHED: 'green', IN_PROGRESS: 'blue', COMPLETED: 'purple', CANCELLED: 'red' };

export default async function Competition({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const u = await requirePriv(['CD_COMPETITION_PRV', 'CD_COMPETITION_ENTRY_PRV', 'CD_COMPETITION_SCORE_PRV']);
  const { id } = await params;
  if (!(await assertCompetitionAccess(u, id))) notFound();
  const sp = await searchParams;
  const c = await loadCompetition(id, u.enterpriseId);
  if (!c) notFound();
  const organiser = can(u, 'CD_COMPETITION_PRV', 'WRITE');
  if (c.status_code === 'DRAFT') { if (organiser) redirect(`/competitions/${id}/setup`); notFound(); }
  const tab = s(sp.tab) ?? 'overview';
  const back = here(`/competitions/${id}`, { tab });
  const cats = await compCategories(c);
  const arenas = await sql`select ca.id, a.name, a.location,
      (select string_agg((select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = st.person_id order by effective_start_date desc limit 1) || case when st.role_code = 'INCHARGE' then ' (incharge)' else '' end, ', ' order by st.role_code, st.id)
        from cmp_arena_staff st where st.competition_arena_id = ca.id) staff
    from cmp_competition_arena ca join cmp_arena a on a.id = ca.arena_id where ca.competition_id = ${id} order by a.name`;
  const tabs: [string, string][] = [['overview', 'Overview'], ['entries', `Entries (${cats.reduce((t, k) => t + k.entries, 0)})`], ['day', 'Competition Day'], ['results', 'Results'], ['points', 'Points Table'], ...(organiser ? [['fees', 'Fees'] as [string, string], ['guests', 'Guest Fees'] as [string, string]] : [])];
  // progress of each category: the stage and round being played, bouts scored, skills evaluated
  const progress = tab === 'day' ? await sql`select cc.id,
      (select json_build_object('stage', b.stage_no, 'round', b.round_no) from cmp_bout b where b.comp_category_id = cc.id order by b.stage_no desc, b.round_no desc limit 1) last,
      (select count(*) from cmp_bout b where b.comp_category_id = cc.id and b.bye_flag = 'N')::int bouts,
      (select count(*) from cmp_bout b where b.comp_category_id = cc.id and b.bye_flag = 'N' and b.status_code = 'DONE')::int done,
      (select count(*) from cmp_bout b where b.comp_category_id = cc.id and b.status_code = 'LIVE')::int live,
      (select count(*) from cmp_entry e where e.comp_category_id = cc.id and e.status_code <> 'WITHDRAWN' and exists (select 1 from cmp_skill_score x where x.entry_id = e.id))::int skill_started,
      (select count(*) from cmp_entry e where e.comp_category_id = cc.id and e.status_code <> 'WITHDRAWN' and e.skill_done_flag = 'Y')::int skill_done,
      (select json_agg(json_build_object('no', st.stage_no, 'name', st.name) order by st.stage_no) from cmp_tournament_stage st where st.type_id = coalesce(cc.tournament_type_id, ${c.tournament_type_id})) stages
    from cmp_comp_category cc where cc.competition_id = ${id}` : [];
  const results = tab === 'results' ? await sql`select e.comp_category_id, e.final_position, e.skill_score,
      coalesce(t.name, gu.full_name || ' (guest – ' || coalesce(gs.name, '') || ')', (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = e.person_id order by effective_start_date desc limit 1)) name
    from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id left join cmp_team t on t.id = e.team_id left join cmp_guest gu on gu.id = e.guest_id left join cmp_school gs on gs.id = gu.school_id
    where cc.competition_id = ${id} and e.final_position is not null order by e.final_position, name` : [];
  return (
    <div className="max-w-7xl">
      <PageHeader title={c.name} subtitle={<>{c.code} · {c.sport_name} · {c.competition_type === 'TEAM' ? 'Team' : 'Individual'} · Level {c.level_no} {c.level_name} · {fmtDate(c.start_date)}{c.end_date !== c.start_date ? ` – ${fmtDate(c.end_date)}` : ''} · <Badge color={COLOR[c.status_code]}>{c.status_code.replace('_', ' ')}</Badge></>}
        actions={<>{organiser && <Link href={`/competitions/${id}/setup?step=7`} className="btn">Setup</Link>}
          {organiser && c.status_code !== 'DRAFT' && (
            <details className="relative" data-rollback><summary className="btn list-none">Roll back…</summary>
              <form action={unpublishCompetition.bind(null, id)} className="absolute right-0 z-10 mt-1 w-80 space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-lg">
                <Back to={back} />
                <p>Take the competition back to <b>draft</b> (unpublished). Registrations and fees are kept.</p>
                {c.status_code !== 'PUBLISHED' && <label className="flex items-start gap-2 text-red-700"><input type="checkbox" name="wipe" value="Y" /> Also delete fixtures, scores and results (the competition day has begun)</label>}
                <ConfirmButton className="btn btn-danger w-full" message="Roll the competition back to draft?">Roll back to draft</ConfirmButton>
              </form></details>)}
          <Link href="/competitions" className="btn">All competitions</Link></>} />
      <Flash sp={sp} />
      <Tabs tabs={tabs} active={tab} base={`/competitions/${id}`} />
      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card"><h2 className="h2 mb-2">Details</h2><table className="tbl"><tbody>
            <tr><td className="w-44 text-slate-500">Venue</td><td>{c.venue ?? '—'}</td></tr>
            <tr><td className="text-slate-500">Registration</td><td>{fmtDate(c.registration_open)} – {fmtDate(c.registration_close)}{c.action_cutoff ? ` · changes until ${fmtDate(c.action_cutoff)}` : ''}</td></tr>
            <tr><td className="text-slate-500">Format</td><td>{c.tournament_type_name} · bye: {label3(BYE_SYSTEMS, c.bye_system)} · order: {label3(DRAW_METHODS, c.draw_method)}</td></tr>
            <tr><td className="text-slate-500">Evaluation</td><td>{c.template_name} ({processLabel(c.process_code)})</td></tr>
            <tr><td className="text-slate-500">Fee</td><td>{c.fee_amount ? money(c.fee_amount) : 'none'}</td></tr>
          </tbody></table></div>
          <div className="card"><h2 className="h2 mb-2">Arenas</h2><table className="tbl"><tbody>{arenas.map((a) => <tr key={a.id}><td className="font-medium">{a.name}<div className="text-xs text-slate-500">{a.location}</div></td><td className="text-sm">{a.staff ?? '—'}</td></tr>)}</tbody></table></div>
          <div className="card lg:col-span-2"><h2 className="h2 mb-2">Categories</h2>
            <table className="tbl"><thead><tr><th>Category</th><th>Arena</th><th>Evaluation</th><th>Tournament type</th><th>Bye / order</th><th>Fee</th><th>Entries</th></tr></thead>
              <tbody>{cats.map((k) => <tr key={k.id}><td className="font-medium"><Link className="link" href={`/competitions/${id}?tab=entries&cat=${k.id}`}>{k.name}</Link></td><td>{k.arena_name ?? '—'}</td><td>{k.template_name}</td><td>{k.type_name}</td>
                <td className="text-sm">{label3(BYE_SYSTEMS, k.bye)} / {label3(DRAW_METHODS, k.draw)}</td><td>{k.fee ? money(k.fee) : '—'}</td><td>{k.entries}</td></tr>)}</tbody></table></div>
        </div>
      )}
      {tab === 'day' && (
        <div className="card" data-day>
          <table className="tbl"><thead><tr><th>Category</th><th>Arena</th><th>Entries</th><th>Status</th><th>Now</th><th /></tr></thead>
            <tbody>{cats.map((k) => <tr key={k.id}><td className="font-medium">{k.name}</td><td>{k.arena_name ?? '—'}</td><td>{k.entries}</td>
              {(() => {
                const p = progress.find((x) => String(x.id) === String(k.id));
                const started = k.status_code !== 'OPEN' || (p && (p.bouts > 0 || p.skill_started > 0));
                const label = k.status_code === 'COMPLETED' ? 'Completed' : started ? 'Running' : 'Not started';
                const stageName = p?.last ? (p.stages ?? []).find((x: { no: number }) => x.no === p.last.stage)?.name ?? `Level ${p.last.stage}` : null;
                const now = k.status_code === 'COMPLETED' ? 'Results out' : [
                  p?.last && `${(p.stages ?? []).length > 1 ? `${stageName} · ` : ''}Round ${p.last.round}`,
                  p?.bouts ? `${p.done} of ${p.bouts} bouts scored${p.live ? ` · ${p.live} live` : ''}` : null,
                  p?.skill_started ? `skills: ${p.skill_done} of ${k.entries} evaluated` : null,
                ].filter(Boolean).join(' · ');
                return <><td><Badge color={label === 'Completed' ? 'purple' : label === 'Running' ? 'blue' : 'gray'}>{label}</Badge></td><td className="text-sm" data-now>{now}</td></>;
              })()}
              <td><Link className="btn btn-sm btn-primary" href={`/competitions/${id}/day/${k.id}`}>Open</Link></td></tr>)}</tbody></table>
          <p className="mt-2 text-sm text-slate-500">Open a category to enter slot numbers, make the fixtures, evaluate skills and score bouts (with the round timer).</p>
        </div>
      )}
      {tab === 'results' && (
        <div className="grid gap-4 md:grid-cols-2" data-results>
          {cats.map((k) => { const rs = results.filter((r) => String(r.comp_category_id) === String(k.id)); return (
            <div key={k.id} className="card"><h2 className="h2 mb-2">{k.name} {k.status_code !== 'COMPLETED' && <Badge color="gray">not finished</Badge>}</h2>
              {rs.length ? <table className="tbl"><tbody>{rs.map((r, i) => <tr key={i}><td className="w-24 font-semibold">{['', '🥇 1st', '🥈 2nd', '🥉 3rd'][r.final_position] ?? `${r.final_position}th`}</td><td>{r.name}</td><td className="text-sm text-slate-500">{r.skill_score !== null ? `skill ${fmtScore(r.skill_score, k.score_display)}` : ''}</td></tr>)}</tbody></table>
                : <p className="text-sm text-slate-500">No results yet.</p>}</div>); })}
        </div>
      )}
      {tab === 'entries' && <EntriesTab u={u} c={c} cat={s(sp.cat)} back={`/competitions/${id}?tab=entries`} q={s(sp.gq)} />}
      {tab === 'guests' && organiser && <GuestFees c={c} back={back} />}
      {tab === 'fees' && organiser && <FeesTab c={c} status={s(sp.status)} cat={s(sp.cat)} />}
      {tab === 'points' && <PointsTab c={c} organiser={organiser} back={here(`/competitions/${id}`, { tab, team: s(sp.team) ?? undefined })} team={s(sp.team)} />}
    </div>
  );
}
