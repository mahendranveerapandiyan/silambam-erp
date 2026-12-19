import type { SessionUser } from '@/lib/auth';
import { sql, type Row } from '@/lib/db';
import { money } from '@/lib/util';
import { compCategories, registrableStudents, registrationState, categoryOpen, eligible, ruleNamer, managesAll } from '@/lib/cmpCompetition';
import { sanitizeConfig } from '@/lib/cmpConfig';
import type { Rule } from '@/lib/tournament';
import { Back, Badge, Empty } from '@/components/ui';
import { CheckAll, ConfirmButton } from '@/components/client';
import { registerStudents, registerTeam, withdrawEntries, registerGuests } from '../actions';
import { guestsOf, guestEligible } from '@/lib/cmpGuests';
import { can } from '@/lib/auth';
import { competitionFees } from '@/lib/cmpFees';
import { CompFeeRows } from './CompFeeRows';

/** Competition › Entries: masters register their students (or teams) per category; withdrawing cancels unpaid fees. */
export async function EntriesTab({ u, c, cat, back, q }: { u: SessionUser; c: Row; cat: string | null; back: string; q?: string | null }) {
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
      t.name team_name, d.payment_status, coalesce(d.amount, e.fee_amount) fee_amt, gu.full_name guest_name, gu.guest_number, gs.name guest_school,
      (select string_agg((select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = m.person_id order by effective_start_date desc limit 1) || case when m.substitute_flag = 'Y' then ' (sub)' else '' end, ', ')
        from cmp_entry_member m where m.entry_id = e.id) members
    from cmp_entry e left join assignment a on a.person_id = e.person_id and a.assignment_type = 'STUDENT' left join cmp_team t on t.id = e.team_id
    left join fee_demand_v d on d.id = e.fee_demand_id left join cmp_guest gu on gu.id = e.guest_id left join cmp_school gs on gs.id = gu.school_id
    where e.comp_category_id = ${k.id} and e.status_code <> 'WITHDRAWN' order by t.name nulls last, coalesce(full_name, gu.full_name)`;
  const pool = await registrableStudents(u, c);
  const mine = new Set(pool.map((s) => String(s.row.person_id)));
  const cfg = k.template_config ? sanitizeConfig(k.template_config, k.process_code) : null;
  const pickSkills = false as false | typeof cfg; // option based: the method is chosen in the arena, at each bout
  const rules = (await sql`select field_code, operator, value from cmp_category_rule where category_id = ${k.category_id}`) as unknown as Rule[];
  const describe = await ruleNamer(u.enterpriseId);
  const taken = new Set(entries.map((e) => String(e.person_id)));
  const candidates = k.competition_type === 'TEAM' ? [] : pool.filter((s) => !taken.has(String(s.row.person_id))).map((s) => ({ s, e: eligible(rules, s.facts, describe) }));
  const ok = candidates.filter((x) => x.e.ok), notOk = candidates.filter((x) => !x.e.ok);
  // team categories: members must meet the category rules and not be in another team of the category
  const inTeams = k.competition_type === 'TEAM' ? new Set((await sql`select m.person_id from cmp_entry_member m join cmp_entry e on e.id = m.entry_id where e.comp_category_id = ${k.id} and e.status_code <> 'WITHDRAWN'`).map((r) => String(r.person_id))) : new Set<string>();
  const memberPool = k.competition_type === 'TEAM' ? pool.filter((s) => !inTeams.has(String(s.row.person_id))).map((s) => ({ s, e: eligible(rules, s.facts, describe) })) : [];
  const fitMembers = memberPool.filter((x) => x.e.ok).map((x) => x.s), notFit = memberPool.filter((x) => !x.e.ok);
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
                  <td className="font-medium">{e.team_name ?? e.full_name ?? e.guest_name}{e.guest_name && <span className="ml-1 rounded bg-amber-100 px-1 text-xs font-normal text-amber-800">Guest – {e.guest_school}</span>}</td><td className="text-sm">{e.team_name ? e.members : e.guest_number ?? e.assignment_number}</td>
                  {pickSkills && <td className="text-sm">{e.method_code === 'SPARRING' ? 'Sparring' : ''}{e.skills?.length ? `${e.method_code === 'SKILL' ? 'Skill: ' : ''}${e.skills.map((s: string) => cfg!.skills.find((x) => x.key === s)?.name ?? s).join(', ')}` : ''}</td>}
                  <td>{e.fee_amt ? <>{money(e.fee_amt)} {e.guest_name ? <span className="text-xs text-slate-500">school pays</span> : <Badge color={e.payment_status === 'PAID' ? 'green' : 'amber'}>{e.payment_status}</Badge>}</> : '—'}</td><td className="text-xs text-slate-500">{e.registered_by}</td></tr>
              );
            })}</tbody></table>
        ) : <Empty>Nobody registered yet.</Empty>}
        {st.open && entries.length > 0 && <div className="mt-2"><ConfirmButton className="btn" message="Withdraw the ticked entries? Unpaid competition fees are cancelled.">Withdraw ticked</ConfirmButton></div>}
      </form>

      {await (async () => {
        // competition fees of this category: masters see (and mark) their own students' fees, organisers everyone's
        const people = [...new Set([...entries.filter((e) => e.person_id).map((e) => String(e.person_id)),
          ...(await sql`select m.person_id from cmp_entry_member m join cmp_entry e on e.id = m.entry_id where e.comp_category_id = ${k.id} and e.status_code <> 'WITHDRAWN'`).map((r) => String(r.person_id))])]
          .filter((p) => all || mine.has(p));
        const fees = await competitionFees(id, { personIds: people, description: `${c.name} – ${k.name}` });
        if (!fees.length) return null;
        const mayAct = can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE') || can(u, 'CD_COMPETITION_PRV', 'WRITE');
        return <div className="card overflow-x-auto" data-category-fees><h2 className="h2 mb-2">Competition fees – {k.name}{all ? '' : ' (your students)'}</h2>
          <CompFeeRows compId={id} rows={fees} back={kb} act={mayAct} /></div>;
      })()}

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

      {(await (async () => {
        // guest participants (other schools): organisers / guest managers, individual categories
        const mayGuests = (all || can(u, 'CD_COMPETITION_GUEST_PRV', 'WRITE')) && k.competition_type !== 'TEAM' && cs.open && (!cs.fixtures || k.process_code === 'SKILL') && ['PUBLISHED', 'IN_PROGRESS'].includes(c.status_code);
        if (!mayGuests) return null;
        const taken = new Set(entries.filter((e) => e.guest_id).map((e) => String(e.guest_id)));
        const pool = (await guestsOf(u.enterpriseId, { q, active: true })).filter((g) => !taken.has(String(g.id)));
        const full = await sql`select * from cmp_guest where enterprise_id = ${u.enterpriseId} and active_flag = 'Y'`;
        const byId = new Map(full.map((g) => [String(g.id), g]));
        const rows = pool.map((g) => ({ g, e: guestEligible(rules, byId.get(String(g.id))!, c.start_date, describe) }));
        const fit = rows.filter((x) => x.e.ok), unfit = rows.filter((x) => !x.e.ok);
        return (
          <div className="card" data-register-guests>
            <h2 className="h2 mb-1">Register guests (other schools)</h2>
            <p className="mb-2 text-sm text-slate-500">Guest participants recorded once under Competitions › Guest Participants – pick them again for every competition. Checked on age, gender, weight and height; they count as “Open”.</p>
            <form className="mb-2 flex gap-2 text-sm"><input type="hidden" name="tab" value="entries" /><input type="hidden" name="cat" value={String(k.id)} />
              <input name="gq" defaultValue={q ?? ''} className="input !w-72" placeholder="Search name, school, GST no., identity no." /><button className="btn">Search</button></form>
            <form action={registerGuests.bind(null, id, String(k.id))}>
              <Back to={kb} />
              {fit.length ? <table className="tbl"><thead><tr><th className="w-8"><CheckAll name="guest_ids" /></th><th>Guest</th><th>School</th><th>Age</th><th>Weight</th><th>Identity</th></tr></thead>
                <tbody>{fit.map(({ g }) => <tr key={g.id}><td><input type="checkbox" name="guest_ids" value={g.id} /></td><td>{g.full_name}<div className="text-xs text-slate-500">{g.guest_number}</div></td><td className="text-sm">{g.school_name}</td>
                  <td>{g.date_of_birth ? Math.floor((Date.parse(c.start_date) - Date.parse(g.date_of_birth)) / 31557600000) : '—'}</td><td>{g.weight_kg ? `${Number(g.weight_kg)} kg` : '—'}</td><td className="font-mono text-xs">{g.id_number ?? ''}</td></tr>)}</tbody></table>
                : <Empty>No guest participants fit {k.name}{q ? ' for this search' : ''}.</Empty>}
              {fit.length > 0 && <button className="btn btn-primary mt-2">Register ticked guests</button>}
            </form>
            {unfit.length > 0 && <details className="mt-2 text-sm"><summary className="cursor-pointer text-slate-500">{unfit.length} guest(s) do not fit {k.name}</summary>
              <ul className="mt-1 list-disc pl-5 text-xs text-slate-600">{unfit.slice(0, 40).map(({ g, e }) => <li key={g.id}>{g.full_name} ({g.school_name}): {e.why.join('; ')}</li>)}</ul></details>}
          </div>
        );
      })())}

      {st.open && !cs.fixtures && k.competition_type === 'TEAM' && (
        <form action={registerTeam.bind(null, id, String(k.id))} className="card grid gap-3 sm:grid-cols-3" data-register-team>
          <Back to={kb} />
          <h2 className="h2 sm:col-span-3">Register a team</h2>
          <label className="text-sm">Team *<select name="team_id" className="input">{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="text-sm">Members * {k.min_members ? `(${k.min_members}–${k.max_members ?? '?'})` : ''} – Ctrl / ⌘ for several
            <select multiple name="member_ids" className="input h-32">{fitMembers.map((s) => <option key={s.row.person_id} value={s.row.person_id}>{s.row.full_name} ({s.row.assignment_number})</option>)}</select></label>
          <label className="text-sm">Substitute (SUB card)<select name="sub_person_id" className="input"><option value="">—</option>{fitMembers.map((s) => <option key={s.row.person_id} value={s.row.person_id}>{s.row.full_name}</option>)}</select></label>
          {rules.length > 0 && <p className="muted text-sm sm:col-span-3" data-member-rules>Members must meet: {rules.map(describe).join(' and ')}.{notFit.length > 0 && <> Not eligible: {notFit.map((x) => `${x.s.row.full_name} (${x.e.why.join('; ')})`).join(', ')}.</>}</p>}
          <div className="sm:col-span-3">{teams.length ? <button className="btn btn-primary">Register team</button> : <span className="text-sm text-slate-500">All teams of this competition are registered.</span>}</div>
        </form>
      )}
    </div>
  );
}
