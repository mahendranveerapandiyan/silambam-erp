import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { ensureSeeds } from '@/lib/competitions';
import { PageHeader, Flash, Back, Field, Badge, type SP, s } from '@/components/ui';
import { ShowFor } from '@/components/client';
import { saveTournamentType } from '../actions';

const FORMATS: [string, string][] = [['KNOCKOUT', 'Knockout'], ['POINTS', 'Points table (round robin)'], ['COMBINED', 'Combined – levels of points and knockout']];

/** Competitions › Tournament Types: knockout, points table, or levels combining both (group stage → Top 16 → … → Final). */
export default async function TournamentTypes({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_COMPETITION_SETUP_PRV');
  const sp = await searchParams;
  await ensureSeeds(u.enterpriseId);
  const types = await sql`select * from cmp_tournament_type where enterprise_id = ${u.enterpriseId} order by seeded_flag desc, name`;
  const stages = types.length ? await sql`select * from cmp_tournament_stage where type_id in ${sql(types.map((t) => t.id))} order by stage_no` : [];
  const edit = types.find((t) => String(t.id) === s(sp.edit));
  const mine = edit ? stages.filter((x) => String(x.type_id) === String(edit.id)) : [];
  const rows = Array.from({ length: Math.max(6, mine.length + 2) }, (_, i) => mine[i] ?? null);
  const back = `/competitions/setup/tournament-types${edit ? `?edit=${edit.id}` : ''}`;
  return (
    <div className="max-w-6xl">
      <PageHeader title="Tournament Types" subtitle="How a category is played out. A combined type runs in levels: e.g. Level 1 group matches on points, Level 2 Top 16 knockout, Level 3 Quarter Finals, Level 4 Semi Finals, Level 5 Final." />
      <Flash sp={sp} />
      <div className="mb-4 grid gap-4 md:grid-cols-3">
        {types.map((t) => (
          <div key={t.id} className={`card ${edit?.id === t.id ? 'ring-2 ring-sky-300' : ''}`} data-type={t.code}>
            <div className="mb-1 flex items-center justify-between"><span className="font-semibold">{t.name}</span>{t.seeded_flag === 'Y' && <Badge color="blue">Standard</Badge>}</div>
            <div className="mb-2 text-xs text-slate-500">{FORMATS.find(([k]) => k === t.format)?.[1]} · win {Number(t.points_win)} / draw {Number(t.points_draw)} / loss {Number(t.points_loss)} pts · {t.third_place_flag === 'N' ? 'joint 3rd place' : '3rd place match'}</div>
            <ol className="mb-2 list-decimal space-y-0.5 pl-5 text-sm">{stages.filter((x) => String(x.type_id) === String(t.id)).map((x) => (
              <li key={x.id}>{x.name} <span className="text-xs text-slate-500">({x.format === 'POINTS' ? `points${x.groups_count ? `, ${x.groups_count} group(s)` : ''}` : 'knockout'}{x.advance_count ? ` · ${x.advance_count} go through` : ''})</span></li>))}</ol>
            <Link className="link text-sm" href={`/competitions/setup/tournament-types?edit=${t.id}`}>Edit</Link>
          </div>
        ))}
      </div>
      <form action={saveTournamentType.bind(null, edit ? String(edit.id) : null)} className="card grid gap-3 sm:grid-cols-4" key={edit ? String(edit.id) : 'new'} data-type-form>
        <Back to={back} />
        <h2 className="h2 sm:col-span-4">{edit ? `Edit ${edit.name}` : 'Add a tournament type'}</h2>
        <Field label="Name *"><input name="name" required defaultValue={edit?.name} className="input" /></Field>
        <Field label="Format *"><select name="format" defaultValue={edit?.format ?? 'COMBINED'} className="input">{FORMATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <ShowFor select="format" />
        <Field label="Status"><select name="active_flag" defaultValue={edit?.active_flag ?? 'Y'} className="input"><option value="Y">Active</option><option value="N">Inactive</option></select></Field>
        <Field label="Description"><input name="description" defaultValue={edit?.description ?? ''} className="input" /></Field>
        <div className="grid grid-cols-3 gap-2 sm:col-span-4" data-show-for-format="POINTS,COMBINED">
          <Field label="Points for a win"><input name="points_win" type="number" step="0.5" defaultValue={edit ? Number(edit.points_win) : 3} className="input" /></Field>
          <Field label="Points for a draw"><input name="points_draw" type="number" step="0.5" defaultValue={edit ? Number(edit.points_draw) : 1} className="input" /></Field>
          <Field label="Points for a loss"><input name="points_loss" type="number" step="0.5" defaultValue={edit ? Number(edit.points_loss) : 0} className="input" /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm sm:col-span-4" data-show-for-format="KNOCKOUT,COMBINED"><input type="checkbox" name="third_place" value="Y" defaultChecked={edit ? edit.third_place_flag !== 'N' : true} /> 3rd place match – the two losing semi-finalists play for 3rd place (untick: both share 3rd place)</label>
        <div className="sm:col-span-4" data-show-for-format="COMBINED,POINTS,KNOCKOUT">
          <div className="label mb-1">Levels <span className="font-normal text-slate-500">(in order; leave a name empty to drop the level)</span></div>
          <table className="tbl"><thead><tr><th className="w-12">Level</th><th>Name</th><th>Played as</th><th>Groups (points)</th><th>How many go through</th></tr></thead>
            <tbody>{rows.map((x, i) => (
              <tr key={i}><td>{i + 1}</td>
                <td><input name={`st_name_${i + 1}`} defaultValue={x?.name ?? ''} className="input" placeholder={i === 0 ? 'e.g. Level 1 – Group Stage' : ''} /></td>
                <td><select name={`st_format_${i + 1}`} defaultValue={x?.format ?? (i === 0 ? 'POINTS' : 'KNOCKOUT')} className="input"><option value="POINTS">Points (round robin)</option><option value="KNOCKOUT">Knockout</option></select></td>
                <td><input name={`st_groups_${i + 1}`} type="number" min={1} defaultValue={x?.groups_count ?? ''} className="input" /></td>
                <td><input name={`st_advance_${i + 1}`} type="number" min={1} defaultValue={x?.advance_count ?? ''} className="input" /></td></tr>))}</tbody></table>
          <p className="mt-1 text-xs text-slate-500">For a plain knockout or points table one level is enough. “Played as” applies to combined types; in a knockout level the losers are eliminated.</p>
        </div>
        <div><button className="btn btn-primary">Save</button>{edit && <Link href="/competitions/setup/tournament-types" className="btn ml-2">New</Link>}</div>
      </form>
    </div>
  );
}
