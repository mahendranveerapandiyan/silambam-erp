import type { SessionUser } from '@/lib/auth';
import { sql, type Row } from '@/lib/db';
import { money } from '@/lib/util';
import { compCategories, registrableStudents, registrationState, categoryOpen, eligible, ruleNamer, managesAll } from '@/lib/cmpCompetition';
import { sanitizeConfig } from '@/lib/cmpConfig';
import type { Rule } from '@/lib/tournament';
import { Back, Badge, Empty } from '@/components/ui';
import { CheckAll, ConfirmButton } from '@/components/client';
import { registerStudents, registerTeam, withdrawEntries } from '../actions';

/** Competition › Entries: masters register their students (or teams) per category; withdrawing cancels unpaid fees. */
export async function EntriesTab({ u, c, cat, back }: { u: SessionUser; c: Row; cat: string | null; back: string }) {
  const id = String(c.id);
  const cats = await compCategories(c);
  const k = cats.find((x) => String(x.id) === cat) ?? cats[0];
  if (!k) return <div className="card"><Empty>No categories.</Empty></div>;
  const st0 = registrationState(u, c);
  const cs = await categoryOpen(k);
  const st = cs.open ? st0 : { open: false, why: cs.why };
  const all = managesAll(u);
  const entries = await sql`select e.*, a.assignment_number,
      (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = e.person_id order by effective_start_date desc limit 1) full_name,
      t.name team_name, d.payment_status, d.amount fee_amt,
      (select string_agg((select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = m.person_id order by effective_start_date desc limit 1) || case when m.substitute_flag = 'Y' then ' (sub)' else '' end, ', ')
        from cmp_entry_member m where m.entry_id = e.id) members
    from cmp_entry e left join assignment a on a.person_id = e.person_id and a.assignment_type = 'STUDENT' left join cmp_team t on t.id = e.team_id
    left join fee_demand_v d on d.id = e.fee_demand_id
    where e.comp_category_id = ${k.id} and e.status_code <> 'WITHDRAWN' order by t.name nulls last, full_name`;
  const pool = await registrableStudents(u, c);
  const mine = new Set(pool.map((s) => String(s.row.person_id)));
  const cfg = k.template_config ? sanitizeConfig(k.template_config, k.process_code) : null;
  const pickSkills = false as false | typeof cfg; // option based: the method is chosen in the arena, at each bout
  const rules = (await sql`select field_code, operator, value from cmp_category_rule where category_id = ${k.category_id}`) as unknown as Rule[];
  const describe = await ruleNamer(u.enterpriseId);
  const taken = new Set(entries.map((e) => String(e.person_id)));
  const candidates = k.competition_type === 'TEAM' ? [] : pool.filter((s) => !taken.has(String(s.row.person_id))).map((s) => ({ s, e: eligible(rules, s.facts, describe) }));
  const ok = candidates.filter((x) => x.e.ok), notOk = candidates.filter((x) => !x.e.ok);
  const teams = k.competition_type === 'TEAM' ? await sql`select t.* from cmp_competition_team ct join cmp_team t on t.id = ct.team_id where ct.competition_id = ${id}
    and not exists (select 1 from cmp_entry e where e.comp_category_id = ${k.id} and e.team_id = t.id and e.status_code <> 'WITHDRAWN') order by t.name` : [];
  const kb = `${back}&cat=${k.id}`;
  return (
    <div className="space-y-4" data-entries>
      <div className="flex flex-wrap gap-2">{cats.map((x) => (
        <a key={x.id} href={`${back}&cat=${x.id}`} className={`btn ${x.id === k.id ? 'btn-primary' : ''}`}>{x.name} <span className="ml-1 rounded bg-black/10 px-1.5 text-xs">{x.entries}</span></a>))}</div>
      <div className="card text-sm">
        <b>{k.name}</b> · {k.template_name ?? '—'} · {k.type_name ?? '—'} · fee {k.fee ? money(k.fee) : 'none'}
        {!st.open && <div className="mt-1 text-amber-700">{st.why}</div>}
        {st.open && cs.fixtures && <div className="mt-1 text-amber-700">{cs.why}.</div>}
        {st.open && !cs.fixtures && c.status_code === 'IN_PROGRESS' && <div className="mt-1 text-slate-600">The competition has started – late entries are still accepted until this category&apos;s fixtures are made.</div>}
        {!all && <div className="mt-1 text-slate-500">You see and register only your own students.</div>}
      </div>

      <form action={withdrawEntries.bind(null, id, String(k.id))} className="card">
        <Back to={kb} />
        <h2 className="h2 mb-2">Registered ({entries.length}{k.competition_type === 'TEAM' && k.max_teams ? ` of ${k.max_teams} teams` : ''})</h2>
        {entries.length ? (
          <table className="tbl"><thead><tr>{st.open && <th className="w-8"><CheckAll name="entry_ids" /></th>}<th>{k.competition_type === 'TEAM' ? 'Team' : 'Student'}</th><th>{k.competition_type === 'TEAM' ? 'Members' : 'Student No.'}</th>
            {pickSkills && <th>Competes by</th>}<th>Fee</th><th>Registered by</th></tr></thead>
            <tbody>{entries.map((e) => {
              const can = st.open && (all || (e.person_id ? mine.has(String(e.person_id)) : true));
              return (
                <tr key={e.id}>{st.open && <td>{can && <input type="checkbox" name="entry_ids" value={e.id} />}</td>}
                  <td className="font-medium">{e.team_name ?? e.full_name}</td><td className="text-sm">{e.team_name ? e.members : e.assignment_number}</td>
                  {pickSkills && <td className="text-sm">{e.method_code === 'SPARRING' ? 'Sparring' : ''}{e.skills?.length ? `${e.method_code === 'SKILL' ? 'Skill: ' : ''}${e.skills.map((s: string) => cfg!.skills.find((x) => x.key === s)?.name ?? s).join(', ')}` : ''}</td>}
                  <td>{e.fee_amt ? <>{money(e.fee_amt)} <Badge color={e.payment_status === 'PAID' ? 'green' : 'amber'}>{e.payment_status}</Badge></> : '—'}</td><td className="text-xs text-slate-500">{e.registered_by}</td></tr>
              );
            })}</tbody></table>
        ) : <Empty>Nobody registered yet.</Empty>}
        {st.open && entries.length > 0 && <div className="mt-2"><ConfirmButton className="btn" message="Withdraw the ticked entries? Unpaid competition fees are cancelled.">Withdraw ticked</ConfirmButton></div>}
      </form>

      {st.open && k.competition_type !== 'TEAM' && (
        <form action={registerStudents.bind(null, id, String(k.id))} className="card" data-register>
          <Back to={kb} />
          <h2 className="h2 mb-1">Register students</h2>
          <p className="mb-2 text-sm text-slate-500">Students{all ? '' : ' of your classes'} who fit {k.name}. {pickSkills ? (cfg!.combine.mode === 'CHOOSE' ? 'Choose how each competes: skill(s) or sparring.' : `Choose the skill${cfg!.combine.multiple_skills ? '(s)' : ''} each shows before the fight.`) : ''}</p>
          {ok.length ? (
            <table className="tbl"><thead><tr><th className="w-8"><CheckAll name="person_ids" /></th><th>Student</th><th>Student No.</th>{pickSkills && cfg!.combine.mode === 'CHOOSE' && <th>Competes by</th>}{pickSkills && <th>Skill(s)</th>}</tr></thead>
              <tbody>{ok.map(({ s }) => (
                <tr key={s.row.person_id}><td><input type="checkbox" name="person_ids" value={s.row.person_id} /></td><td>{s.row.full_name}</td><td className="text-sm">{s.row.assignment_number}</td>
                  {pickSkills && cfg!.combine.mode === 'CHOOSE' && <td><select name={`method_${s.row.person_id}`} className="input !py-1"><option value="SKILL">Skill(s)</option><option value="SPARRING">Sparring</option></select></td>}
                  {pickSkills && <td className="text-sm"><div className="flex flex-wrap gap-2">{cfg!.skills.map((sk, i) => (
                    <label key={sk.key} className="flex items-center gap-1"><input type={cfg!.combine.multiple_skills ? 'checkbox' : 'radio'} name={`skills_${s.row.person_id}`} value={sk.key} defaultChecked={i === 0} />{sk.name}</label>))}</div></td>}
                </tr>))}</tbody></table>
          ) : <Empty>No {all ? '' : 'more of your '}students fit this category.</Empty>}
          {ok.length > 0 && <button className="btn btn-primary mt-2">Register ticked students</button>}
          {notOk.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer text-slate-500">{notOk.length} student(s) do not fit {k.name}</summary>
            <ul className="mt-1 list-disc pl-5 text-xs text-slate-600">{notOk.slice(0, 50).map(({ s, e }) => <li key={s.row.person_id}>{s.row.full_name}: {e.why.join('; ')}</li>)}</ul></details>}
        </form>
      )}

      {st.open && !cs.fixtures && k.competition_type === 'TEAM' && (
        <form action={registerTeam.bind(null, id, String(k.id))} className="card grid gap-3 sm:grid-cols-3" data-register-team>
          <Back to={kb} />
          <h2 className="h2 sm:col-span-3">Register a team</h2>
          <label className="text-sm">Team *<select name="team_id" className="input">{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="text-sm">Members * {k.min_members ? `(${k.min_members}–${k.max_members ?? '?'})` : ''} – Ctrl / ⌘ for several
            <select multiple name="member_ids" className="input h-32">{pool.map((s) => <option key={s.row.person_id} value={s.row.person_id}>{s.row.full_name} ({s.row.assignment_number})</option>)}</select></label>
          <label className="text-sm">Substitute (SUB card)<select name="sub_person_id" className="input"><option value="">—</option>{pool.map((s) => <option key={s.row.person_id} value={s.row.person_id}>{s.row.full_name}</option>)}</select></label>
          <div className="sm:col-span-3">{teams.length ? <button className="btn btn-primary">Register team</button> : <span className="text-sm text-slate-500">All teams of this competition are registered.</span>}</div>
        </form>
      )}
    </div>
  );
}
