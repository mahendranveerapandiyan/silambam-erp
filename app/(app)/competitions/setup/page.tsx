import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { sportsOf } from '@/lib/competitions';
import { BYE_SYSTEMS, DRAW_METHODS, PROCESSES } from '@/lib/cmpConfig';
import { PageHeader, Flash, Back, Field, Badge, Empty, Tabs, type SP, s } from '@/components/ui';
import { saveSport, saveArena, saveTeam, saveLevel } from './actions';

/** Competitions › Sports, Arenas & Teams (and levels, bye systems, processes). */
export default async function CompetitionSetup({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_COMPETITION_SETUP_PRV');
  const sp = await searchParams;
  const tab = s(sp.tab) ?? 'sports';
  const sports = await sportsOf(u.enterpriseId, true);
  const sportId = s(sp.sport) ?? String(sports[0]?.id ?? '');
  const edit = s(sp.edit);
  const back = `/competitions/setup?tab=${tab}${sportId ? `&sport=${sportId}` : ''}`;
  const SportPick = () => (
    <form className="mb-3 flex items-center gap-2 text-sm"><input type="hidden" name="tab" value={tab} />Sport
      <select name="sport" defaultValue={sportId} className="input !w-auto" data-sport-pick>{sports.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      <button className="btn">Show</button></form>
  );
  const sportName = sports.find((x) => String(x.id) === sportId)?.name ?? '';
  const Active = ({ v }: { v: string }) => (v === 'Y' ? <Badge color="green">Active</Badge> : <Badge color="gray">Inactive</Badge>);
  const ActiveSel = ({ v }: { v?: string }) => <Field label="Status"><select name="active_flag" defaultValue={v ?? 'Y'} className="input"><option value="Y">Active</option><option value="N">Inactive</option></select></Field>;

  let body: React.ReactNode = null;
  if (tab === 'sports') {
    const cur = sports.find((x) => String(x.id) === edit);
    body = <>
      <div className="card mb-4"><table className="tbl"><thead><tr><th>Sport</th><th>Code</th><th>Description</th><th>Status</th><th /></tr></thead>
        <tbody>{sports.map((x) => <tr key={x.id}><td className="font-medium">{x.name} {x.seeded_flag === 'Y' && <Badge color="blue">Standard</Badge>}</td><td>{x.code}</td><td>{x.description}</td><td><Active v={x.active_flag} /></td>
          <td><Link className="link" href={`${back}&edit=${x.id}`}>Edit</Link></td></tr>)}</tbody></table></div>
      <form action={saveSport.bind(null, cur ? String(cur.id) : null)} className="card grid gap-3 sm:grid-cols-4" key={edit ?? 'new'}>
        <Back to={back} /><h2 className="h2 sm:col-span-4">{cur ? `Edit ${cur.name}` : 'Add a sport'}</h2>
        <Field label="Name *"><input name="name" required defaultValue={cur?.name} className="input" /></Field>
        {!cur && <Field label="Code"><input name="code" className="input" placeholder="from the name" /></Field>}
        <Field label="Description" className="sm:col-span-2"><input name="description" defaultValue={cur?.description ?? ''} className="input" /></Field>
        <ActiveSel v={cur?.active_flag} />
        <div className="self-end"><button className="btn btn-primary">Save</button>{cur && <Link href={back} className="btn ml-2">Cancel</Link>}</div>
      </form>
    </>;
  } else if (tab === 'arenas' || tab === 'teams') {
    const rows = tab === 'arenas' ? await sql`select * from cmp_arena where enterprise_id = ${u.enterpriseId} and sport_id = ${sportId || 0} order by name`
      : await sql`select id, enterprise_id, sport_id, name, code, colour, coach, active_flag, logo_data is not null has_logo, extract(epoch from last_update_date)::bigint v from cmp_team where enterprise_id = ${u.enterpriseId} and sport_id = ${sportId || 0} order by name`;
    const cur = rows.find((x) => String(x.id) === edit);
    const what = tab === 'arenas' ? 'arena' : 'team';
    body = <>
      <SportPick />
      <div className="card mb-4"><table className="tbl"><thead><tr><th>{tab === 'arenas' ? 'Arena' : 'Team'}</th><th>{tab === 'arenas' ? 'Location' : 'Code / Coach'}</th><th>Status</th><th /></tr></thead>
        <tbody>{rows.map((x) => <tr key={x.id}><td className="font-medium">{/* eslint-disable-next-line @next/next/no-img-element */}{x.has_logo && <img src={`/api/team-logo/${x.id}?v=${x.v}`} alt="" className="mr-2 inline-block h-7 w-7 rounded object-contain align-middle" />}{x.colour && <span className="mr-1 inline-block h-3 w-3 rounded-full align-middle" style={{ background: x.colour }} />}{x.name}</td>
          <td>{tab === 'arenas' ? x.location : [x.code, x.coach].filter(Boolean).join(' · ')}</td><td><Active v={x.active_flag} /></td><td><Link className="link" href={`${back}&edit=${x.id}`}>Edit</Link></td></tr>)}</tbody></table>
        {!rows.length && <Empty>No {what}s for {sportName} yet.</Empty>}</div>
      <form action={(tab === 'arenas' ? saveArena : saveTeam).bind(null, cur ? String(cur.id) : null)} className="card grid gap-3 sm:grid-cols-4" key={`${tab}-${edit ?? 'new'}`}>
        <Back to={back} /><input type="hidden" name="sport_id" value={sportId} />
        <h2 className="h2 sm:col-span-4">{cur ? `Edit ${cur.name}` : `Add a ${what} for ${sportName}`}</h2>
        <Field label="Name *"><input name="name" required defaultValue={cur?.name} className="input" /></Field>
        {tab === 'arenas' ? <>
          <Field label="Location"><input name="location" defaultValue={cur?.location ?? ''} className="input" placeholder="e.g. Main hall, Mat 1" /></Field>
          <Field label="Description"><input name="description" defaultValue={cur?.description ?? ''} className="input" /></Field>
        </> : <>
          <Field label="Short code"><input name="code" defaultValue={cur?.code ?? ''} className="input" /></Field>
          <Field label="Coach / manager"><input name="coach" defaultValue={cur?.coach ?? ''} className="input" /></Field>
          <Field label="Colour"><input type="color" name="colour" defaultValue={cur?.colour ?? '#7a1f1f'} className="input !h-10 !p-1" /></Field>
          <Field label={cur?.has_logo ? 'Logo (upload to replace)' : 'Logo'}><input type="file" name="logo" accept="image/*" className="input" /></Field>
        </>}
        <ActiveSel v={cur?.active_flag} />
        <div className="self-end"><button className="btn btn-primary">Save</button>{cur && <Link href={back} className="btn ml-2">Cancel</Link>}</div>
      </form>
    </>;
  } else if (tab === 'levels') {
    const rows = await sql`select * from cmp_level where sport_id = ${sportId || 0} order by level_no`;
    const cur = rows.find((x) => String(x.id) === edit);
    body = <>
      <SportPick />
      <div className="card mb-4"><table className="tbl"><thead><tr><th>Level</th><th>Name</th><th>Status</th><th /></tr></thead>
        <tbody>{rows.map((x) => <tr key={x.id}><td>{x.level_no}</td><td className="font-medium">{x.name}</td><td><Active v={x.active_flag} /></td><td><Link className="link" href={`${back}&edit=${x.id}`}>Edit</Link></td></tr>)}</tbody></table></div>
      <form action={saveLevel.bind(null, cur ? String(cur.id) : null)} className="card grid gap-3 sm:grid-cols-4" key={edit ?? 'new'}>
        <Back to={back} /><input type="hidden" name="sport_id" value={sportId} />
        <h2 className="h2 sm:col-span-4">{cur ? `Edit level ${cur.level_no}` : `Add a level for ${sportName}`}</h2>
        <Field label="Level no. *"><input name="level_no" type="number" min={1} required defaultValue={cur?.level_no ?? rows.length + 1} className="input" /></Field>
        <Field label="Name *"><input name="name" required defaultValue={cur?.name} className="input" /></Field>
        <ActiveSel v={cur?.active_flag} />
        <div className="self-end"><button className="btn btn-primary">Save</button>{cur && <Link href={back} className="btn ml-2">Cancel</Link>}</div>
      </form>
    </>;
  } else {
    const Info = ({ title, rows }: { title: string; rows: [string, string, string][] }) => (
      <div className="card mb-4"><h2 className="h2 mb-2">{title}</h2>
        <table className="tbl"><tbody>{rows.map(([k, l, d]) => <tr key={k}><td className="w-56 font-medium">{l}</td><td className="text-sm text-slate-600">{d}</td></tr>)}</tbody></table></div>
    );
    body = <>
      <Info title="Evaluation processes (standard)" rows={PROCESSES} />
      <Info title="Bye systems (standard)" rows={BYE_SYSTEMS} />
      <Info title="How the fight order is decided" rows={DRAW_METHODS} />
      <p className="text-sm text-slate-500">These are fixed. Choose them per competition (and per category); the evaluation details are set in <Link className="link" href="/competitions/setup/templates">Evaluation Templates</Link>.</p>
    </>;
  }
  return (
    <div className="max-w-6xl">
      <PageHeader title="Sports, Arenas & Teams" subtitle="The building blocks of competitions. Silambam is set up as standard." />
      <Flash sp={sp} />
      <Tabs tabs={[['sports', 'Sports'], ['arenas', 'Arenas'], ['teams', 'Teams'], ['levels', 'Competition Levels'], ['rules', 'Processes & Bye Systems']]} active={tab} base={`/competitions/setup${sportId ? `?sport=${sportId}` : ''}`} />
      {body}
    </div>
  );
}
