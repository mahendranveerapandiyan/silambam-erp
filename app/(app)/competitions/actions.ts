'use server';
import { sql } from '@/lib/db';
import { requirePriv, requireUser, can, type SessionUser } from '@/lib/auth';
import { act, backOf, formObj, fmtDate, todayISO, addDays, money } from '@/lib/util';
import { notify } from '@/lib/notifications';
import { addDemand, cancelDemandIfUnpaid } from '@/lib/fees';
import { BYE_SYSTEMS, DRAW_METHODS, configProblems, sanitizeConfig } from '@/lib/cmpConfig';
import { STEPS, loadCompetition, compCategories, publishAudience, registrableStudents, registrationState, categoryOpen, eligible, ruleNamer } from '@/lib/cmpCompetition';
import type { Rule } from '@/lib/tournament';
import { guestEligible } from '@/lib/cmpGuests';

const P = 'CD_COMPETITION_PRV';
const stepUrl = (id: string | number, n: number) => `/competitions/${id}/setup?step=${n}`;
const date = (v: string | null | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

async function own(u: SessionUser, id: string) {
  const c = await loadCompetition(id, u.enterpriseId);
  if (!c) throw new Error('Competition not found');
  return c;
}
async function reached(id: string, n: number) { await sql`update cmp_competition set setup_step = greatest(setup_step, ${n}) where id = ${id}`; }
const nextOrStay = (fd: FormData, id: string, n: number, msg: string) => ({ to: fd.get('_next') ? stepUrl(id, n + 1) : stepUrl(id, n), msg });

// ------------------------------------------------------------------ step 1: details
export async function saveCompDetails(id: string | null, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, id ? stepUrl(id, 1) : '/competitions/new'), async () => {
    const o = formObj(fd);
    if (!o.name) throw new Error('Enter the competition name');
    const [sp] = o.sport_id ? await sql`select id from cmp_sport where id = ${o.sport_id} and enterprise_id = ${u.enterpriseId}` : [];
    if (!sp) throw new Error('Choose the sport');
    const type = o.competition_type === 'TEAM' ? 'TEAM' : 'INDIVIDUAL';
    const [lv] = o.level_id ? await sql`select id from cmp_level where id = ${o.level_id} and sport_id = ${sp.id}` : [];
    if (!lv) throw new Error('Choose the competition level');
    const start = date(o.start_date), end = date(o.end_date) ?? date(o.start_date);
    if (!start || !end) throw new Error('Enter the competition date');
    if (end < start) throw new Error('The end date cannot be before the start date');
    const teams = fd.getAll('team_ids').map(String).filter(Boolean);
    if (type === 'TEAM' && teams.length < 2) throw new Error('Choose at least two teams for a team competition');
    const v = { name: o.name, description: o.description, sport_id: sp.id, competition_type: type, level_id: lv.id, start_date: start, end_date: end, venue: o.venue, last_updated_by: u.username, last_update_date: new Date() };
    let cid = id;
    await sql.begin(async (tx) => {
      if (id) {
        const [c] = await tx`select status_code, sport_id, competition_type from cmp_competition where id = ${id} and enterprise_id = ${u.enterpriseId}`;
        if (!c) throw new Error('Competition not found');
        const [used] = await tx`select 1 from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id where cc.competition_id = ${id} limit 1`;
        if (used && (String(c.sport_id) !== String(sp.id) || c.competition_type !== type)) throw new Error('Students are registered – the sport and competition type can no longer change');
        await tx`update cmp_competition set ${tx(v)} where id = ${id}`;
      } else {
        const code = (o.code || '').trim().toUpperCase() || `CMP-${start.slice(0, 4)}-${String(Number((await tx`select count(*)::int n from cmp_competition where enterprise_id = ${u.enterpriseId}`)[0].n) + 1).padStart(3, '0')}`;
        const [dup] = await tx`select 1 from cmp_competition where enterprise_id = ${u.enterpriseId} and code = ${code}`;
        if (dup) throw new Error(`Code ${code} is already used`);
        const [tt] = await tx`select id from cmp_tournament_type where enterprise_id = ${u.enterpriseId} and code = 'KNOCKOUT'`;
        cid = String((await tx`insert into cmp_competition ${tx({ ...v, enterprise_id: u.enterpriseId, code, tournament_type_id: tt?.id ?? null, created_by: u.username })} returning id`)[0].id);
      }
      await tx`delete from cmp_competition_team where competition_id = ${cid}`;
      if (type === 'TEAM') for (const t of teams) {
        const [ok] = await tx`select 1 from cmp_team where id = ${t} and enterprise_id = ${u.enterpriseId} and sport_id = ${sp.id}`;
        if (ok) await tx`insert into cmp_competition_team (competition_id, team_id) values (${cid}, ${t})`;
      }
    });
    await reached(cid!, 2);
    return id ? nextOrStay(fd, id, 1, `${o.name} saved.`) : { to: stepUrl(cid!, 2), msg: `${o.name} created as a draft. Next: arenas and staff.` };
  });
}

// ------------------------------------------------------------------ step 2: arenas & staff
export async function saveCompArenas(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, stepUrl(id, 2)), async () => {
    const c = await own(u, id);
    const chosen = fd.getAll('arena_ids').map(String);
    if (!chosen.length) throw new Error('Choose at least one arena');
    const o = formObj(fd);
    await sql.begin(async (tx) => {
      const ok = (await tx`select id from cmp_arena where enterprise_id = ${u.enterpriseId} and sport_id = ${c.sport_id} and id in ${tx(chosen)}`).map((r) => String(r.id));
      const cur = await tx`select * from cmp_competition_arena where competition_id = ${id}`;
      for (const r of cur) if (!ok.includes(String(r.arena_id))) await tx`delete from cmp_competition_arena where id = ${r.id}`;
      for (const a of ok) {
        const [ca] = await tx`insert into cmp_competition_arena (competition_id, arena_id) values (${id}, ${a}) on conflict (competition_id, arena_id) do update set arena_id = excluded.arena_id returning id`;
        await tx`delete from cmp_arena_staff where competition_arena_id = ${ca.id}`;
        const inch = o[`incharge_${a}`];
        if (inch) await tx`insert into cmp_arena_staff (competition_arena_id, person_id, role_code) values (${ca.id}, ${inch}, 'INCHARGE')`;
        for (const p of fd.getAll(`staff_${a}`).map(String)) if (p && p !== inch) await tx`insert into cmp_arena_staff (competition_arena_id, person_id, role_code) values (${ca.id}, ${p}, 'STAFF') on conflict do nothing`;
      }
    });
    await reached(id, 3);
    return nextOrStay(fd, id, 2, `${chosen.length} arena(s) saved for ${c.name}.`);
  });
}

// ------------------------------------------------------------------ step 3: categories
export async function saveCompCategories(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, stepUrl(id, 3)), async () => {
    const c = await own(u, id);
    const chosen = fd.getAll('category_ids').map(String);
    if (!chosen.length) throw new Error('Choose at least one category');
    const o = formObj(fd);
    await sql.begin(async (tx) => {
      const ok = (await tx`select id from cmp_category where enterprise_id = ${u.enterpriseId} and sport_id = ${c.sport_id} and competition_type = ${c.competition_type} and id in ${tx(chosen)}`).map((r) => String(r.id));
      const cur = await tx`select cc.*, (select count(*) from cmp_entry e where e.comp_category_id = cc.id)::int n from cmp_comp_category cc where cc.competition_id = ${id}`;
      for (const r of cur) if (!ok.includes(String(r.category_id))) {
        if (r.n) throw new Error('A category with registered students cannot be removed – withdraw them first');
        await tx`delete from cmp_comp_category where id = ${r.id}`;
      }
      for (const k of ok) {
        const pick = (f: string) => o[`${f}_${k}`] || null;
        const fee = pick('fee');
        if (fee !== null && !(Number(fee) >= 0)) throw new Error('Fees must be 0 or more');
        const arena = pick('arena');
        const [ar] = arena ? await tx`select id from cmp_competition_arena where id = ${arena} and competition_id = ${id}` : [];
        const v = { competition_arena_id: ar?.id ?? null, eval_template_id: pick('template'), tournament_type_id: pick('ttype'), bye_system: pick('bye'), draw_method: pick('draw'), fee_amount: fee === null ? null : Number(fee) };
        await tx`insert into cmp_comp_category ${tx({ competition_id: id, category_id: k, ...v })}
          on conflict (competition_id, category_id) do update set competition_arena_id = excluded.competition_arena_id, eval_template_id = excluded.eval_template_id,
            tournament_type_id = excluded.tournament_type_id, bye_system = excluded.bye_system, draw_method = excluded.draw_method, fee_amount = excluded.fee_amount`;
      }
    });
    await reached(id, 4);
    return nextOrStay(fd, id, 3, `${chosen.length} categor${chosen.length === 1 ? 'y' : 'ies'} saved.`);
  });
}

// ------------------------------------------------------------------ step 4: format & evaluation (defaults for all categories)
export async function saveCompFormat(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, stepUrl(id, 4)), async () => {
    const c = await own(u, id);
    const o = formObj(fd);
    const [tt] = o.tournament_type_id ? await sql`select id from cmp_tournament_type where id = ${o.tournament_type_id} and enterprise_id = ${u.enterpriseId} and active_flag = 'Y'` : [];
    if (!tt) throw new Error('Choose the tournament type');
    const [et] = o.eval_template_id ? await sql`select * from cmp_eval_template where id = ${o.eval_template_id} and sport_id = ${c.sport_id} and active_flag = 'Y'` : [];
    if (!et) throw new Error('Choose the evaluation template');
    const p = configProblems(sanitizeConfig(et.config, et.process_code), et.process_code);
    if (p.length) throw new Error(`The template “${et.name}” is not complete: ${p[0]}`);
    if (!BYE_SYSTEMS.some(([k]) => k === o.bye_system)) throw new Error('Choose the bye system');
    if (!DRAW_METHODS.some(([k]) => k === o.draw_method)) throw new Error('Choose how the fight order is decided');
    await sql`update cmp_competition set tournament_type_id = ${tt.id}, eval_template_id = ${et.id}, bye_system = ${o.bye_system}, draw_method = ${o.draw_method}, last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    await reached(id, 5);
    return nextOrStay(fd, id, 4, 'Format and evaluation saved.');
  });
}

// ------------------------------------------------------------------ step 5: fees
export async function saveCompFees(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, stepUrl(id, 5)), async () => {
    const c = await own(u, id);
    const o = formObj(fd);
    const fee = o.fee_amount ? Number(o.fee_amount) : null;
    if (fee !== null && !(fee >= 0)) throw new Error('The fee must be 0 or more');
    const due = date(o.fee_due_date);
    if (due && due > c.start_date) throw new Error('The fee should be due before the competition starts');
    await sql`update cmp_competition set fee_amount = ${fee}, fee_due_date = ${due}, last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    await reached(id, 6);
    return nextOrStay(fd, id, 5, fee ? `Fee ${money(fee)} per participant saved.` : 'No fee for this competition.');
  });
}

// ------------------------------------------------------------------ step 6: dates & notifications
export async function saveCompDates(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, stepUrl(id, 6)), async () => {
    const c = await own(u, id);
    const o = formObj(fd);
    const open = date(o.registration_open), close = date(o.registration_close), cutoff = date(o.action_cutoff);
    if (!open || !close) throw new Error('Enter when registrations open and the last date for registration');
    if (close < open) throw new Error('The last registration date cannot be before registrations open');
    if (close > c.start_date) throw new Error('Registrations must close by the competition date');
    if (cutoff && (cutoff < close || cutoff > c.start_date)) throw new Error('The cut-off for changes must be between the last registration date and the competition date');
    await sql`update cmp_competition set registration_open = ${open}, registration_close = ${close}, action_cutoff = ${cutoff},
      notify_staff = ${o.notify_staff === 'Y' ? 'Y' : 'N'}, notify_students = ${o.notify_students === 'Y' ? 'Y' : 'N'}, last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    await reached(id, 7);
    return nextOrStay(fd, id, 6, 'Dates and notifications saved.');
  });
}

// ------------------------------------------------------------------ step 7: publish
export async function publishCompetition(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, stepUrl(id, 7)), async () => {
    const c = await own(u, id);
    if (c.status_code !== 'DRAFT') throw new Error('Already published');
    const cats = await compCategories(c);
    const missing: string[] = [];
    if (!cats.length) missing.push('categories');
    if (!(await sql`select 1 from cmp_competition_arena where competition_id = ${id}`).length) missing.push('arenas');
    if (cats.some((k) => !k.template_id)) missing.push('evaluation template');
    if (cats.some((k) => !k.type_id)) missing.push('tournament type');
    if (!c.registration_open || !c.registration_close) missing.push('registration dates');
    if (missing.length) throw new Error(`Complete the setup first: ${missing.join(', ')}`);
    await sql`update cmp_competition set status_code = 'PUBLISHED', published_at = now(), published_by = ${u.username} where id = ${id}`;
    const vars = { competition_name: c.name, start_date: fmtDate(c.start_date), venue: c.venue, categories: cats.map((k) => k.name).join(', '), registration_close: fmtDate(c.registration_close), sport: c.sport_name };
    let told = 0;
    if (c.notify_staff === 'Y') told += await notify(sql, u.enterpriseId, (await publishAudience(c)).filter((x) => x !== String(u.id)), { category: 'INFO', code: 'CMP_PUBLISHED_STAFF', vars, link: `/competitions/${id}?tab=entries`, actor: u.displayName });
    if (c.notify_students === 'Y') {
      // each student who fits at least one category (and their parents)
      const describe = await ruleNamer(u.enterpriseId);
      const rules = await sql`select r.*, cc.id cc_id from cmp_category_rule r join cmp_comp_category cc on cc.category_id = r.category_id where cc.competition_id = ${id}`;
      const students = c.competition_type === 'TEAM' ? [] : await registrableStudents(u, c);
      for (const s of students) {
        const fits = cats.filter((k) => eligible(rules.filter((r) => String(r.cc_id) === String(k.id)) as unknown as Rule[], s.row ? s.facts : {}, describe).ok);
        if (!fits.length) continue;
        const users = (await sql`select id from user_account where person_id = ${s.row.person_id} and active_flag = 'Y' union select a.user_id from user_student_access a join user_account ua on ua.id = a.user_id and ua.active_flag = 'Y' where a.person_id = ${s.row.person_id}`).map((r) => String(r.id));
        told += await notify(sql, u.enterpriseId, users, { category: 'INFO', code: 'CMP_PUBLISHED_STUDENT', vars: { ...vars, person_id: s.row.person_id, categories: fits.map((k) => k.name).join(', ') }, link: '/portal', actor: u.displayName });
      }
    }
    return { to: `/competitions/${id}`, msg: `${c.name} is published.${told ? ` ${told} notification(s) sent.` : ''} Masters can now register their students.` };
  });
}

/**
 * Roll a published (or running / completed) competition back to draft. Registrations and fees are kept.
 * When the competition day has begun, its fixtures, scores and results are deleted too – only when asked to.
 */
export async function unpublishCompetition(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, `/competitions/${id}`), async () => {
    const c = await own(u, id);
    if (c.status_code === 'DRAFT') throw new Error('The competition is already a draft');
    const [day] = await sql`select (select count(*) from cmp_bout b join cmp_comp_category cc on cc.id = b.comp_category_id where cc.competition_id = ${id})::int bouts,
      (select count(*) from cmp_skill_score x join cmp_entry e on e.id = x.entry_id join cmp_comp_category cc on cc.id = e.comp_category_id where cc.competition_id = ${id})::int skills`;
    const wipe = formObj(fd).wipe === 'Y';
    if ((day.bouts || day.skills) && !wipe) throw new Error(`The competition day has begun (${day.bouts} bout(s), ${day.skills} skill score(s)) – tick “also delete fixtures, scores and results” to roll back`);
    await sql.begin(async (tx) => {
      if (wipe) {
        const cats = (await tx`select id from cmp_comp_category where competition_id = ${id}`).map((r) => String(r.id));
        if (cats.length) {
          await tx`delete from cmp_bout where comp_category_id in ${tx(cats)}`;
          await tx`delete from cmp_stage_entrant where comp_category_id in ${tx(cats)}`;
          await tx`delete from cmp_skill_score where entry_id in (select id from cmp_entry where comp_category_id in ${tx(cats)})`;
          await tx`update cmp_entry set status_code = 'REGISTERED', final_position = null, skill_score = null, skill_done_flag = 'N', result_notified_at = null where comp_category_id in ${tx(cats)} and status_code <> 'WITHDRAWN'`;
          await tx`update cmp_comp_category set status_code = 'OPEN', current_stage = 1, stage_done_flag = 'N' where id in ${tx(cats)}`;
        }
      }
      await tx`update cmp_competition set status_code = 'DRAFT', published_at = null, published_by = null, last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    });
    return { to: stepUrl(id, 7), msg: `${c.name} is back to draft${wipe ? ' – fixtures, scores and results deleted' : ''}. Registrations and fees are kept; publish again when ready.` };
  });
}

export async function deleteCompetition(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, `/competitions/${id}`), async () => {
    const c = await own(u, id);
    if (c.status_code !== 'DRAFT') throw new Error('Only a draft competition can be deleted');
    await sql`delete from cmp_competition where id = ${id}`;
    return { to: '/competitions', msg: `${c.name} deleted.` };
  });
}

// ------------------------------------------------------------------ registration (masters / organisers)
async function feeFor(tx: typeof sql, u: SessionUser, c: Record<string, any>, k: Record<string, any>, personId: string, entryId: string) {
  const amount = k.fee === null || k.fee === undefined ? null : Number(k.fee);
  if (!amount || amount <= 0) return null;
  const [a] = await tx`select a.id, af.academic_year_id, af.business_unit_id from assignment a join assignment_f af on af.id = a.id and ${todayISO()}::date between af.effective_start_date and af.effective_end_date
    where a.person_id = ${personId} and a.assignment_type = 'STUDENT' order by a.id desc limit 1`;
  const due = c.fee_due_date ?? (addDays(c.start_date, -3) < todayISO() ? todayISO() : addDays(c.start_date, -3));
  const did = await addDemand(tx as any, { enterpriseId: u.enterpriseId, personId, feeType: 'COMPETITION', description: `${c.name} – ${k.name}`, amount, dueDate: due, by: u.username,
    sourceType: 'COMPETITION', sourceId: String(c.id), ayId: a?.academic_year_id ?? null, buId: a?.business_unit_id ?? null, assignmentId: a?.id ?? null });
  await tx`update cmp_entry set fee_demand_id = ${did} where id = ${entryId}`;
  return amount;
}

/** Register the ticked students in a category (individual competitions). */
export async function registerStudents(id: string, ccId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, `/competitions/${id}?tab=entries&cat=${ccId}`), async () => {
    if (!can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE') && !can(u, P, 'WRITE')) throw new Error('You cannot register students');
    const c = await own(u, id);
    const st = registrationState(u, c);
    if (!st.open) throw new Error(st.why);
    const k = (await compCategories(c)).find((x) => String(x.id) === ccId);
    if (!k) throw new Error('Category not found');
    const cs = await categoryOpen(k);
    if (!cs.open) throw new Error(cs.why);
    const ids = fd.getAll('person_ids').map(String);
    if (!ids.length) throw new Error('Tick the students to register');
    const describe = await ruleNamer(u.enterpriseId);
    const rules = (await sql`select field_code, operator, value from cmp_category_rule where category_id = ${k.category_id}`) as unknown as Rule[];
    const pool = new Map((await registrableStudents(u, c)).map((s) => [String(s.row.person_id), s]));
    const cfg = k.template_config ? sanitizeConfig(k.template_config, k.process_code) : null;
    const o = formObj(fd);
    let n = 0, fees = 0;
    const regs: { person: string; name: string }[] = [];
    await sql.begin(async (tx) => {
      for (const pid of ids) {
        const s = pool.get(pid);
        if (!s) throw new Error('You can register only your own students');
        const e = eligible(rules, s.facts, describe);
        if (!e.ok) throw new Error(`${s.row.full_name} cannot enter ${k.name}: ${e.why.join('; ')}`);
        // option based: the competing method is chosen in the arena, at each bout – nothing to choose here
        const method: string | null = null, skills: string[] = [];
        // fixtures made: a late entry can only compete on skills (option based – choose one way: skills)
        if (cs.fixtures && k.process_code !== 'SKILL')
          throw new Error(`${s.row.full_name}: ${cs.why}`);
        const [dup] = await tx`select e.id from cmp_entry e where e.comp_category_id = ${ccId} and e.person_id = ${pid} and e.status_code <> 'WITHDRAWN'`;
        if (dup) continue;
        await tx`delete from cmp_entry where comp_category_id = ${ccId} and person_id = ${pid} and status_code = 'WITHDRAWN'`;
        const [en] = await tx`insert into cmp_entry (comp_category_id, person_id, method_code, skills, registered_by) values (${ccId}, ${pid}, ${method}, ${skills}, ${u.username}) returning id`;
        if (await feeFor(tx as unknown as typeof sql, u, c, k, pid, String(en.id))) fees++;
        regs.push({ person: pid, name: s.row.full_name });
        n++;
      }
    });
    for (const r of regs) {
      const users = (await sql`select id from user_account where person_id = ${r.person} and active_flag = 'Y' union select a.user_id from user_student_access a join user_account ua on ua.id = a.user_id and ua.active_flag = 'Y' where a.person_id = ${r.person}`).map((x) => String(x.id));
      await notify(sql, u.enterpriseId, users, { category: 'INFO', code: 'CMP_REGISTERED', vars: { person_id: r.person, student_name: r.name, competition_name: c.name, category: k.name, start_date: fmtDate(c.start_date), venue: c.venue, fee: k.fee ? money(k.fee) : 'none', sport: c.sport_name }, link: '/portal', actor: u.displayName });
    }
    return { msg: `${n} student(s) registered in ${k.name}${fees ? ` · competition fee added to ${fees} fee page(s)` : ''}.` };
  });
}

/** Register a team (team competitions) with its members (and optional substitute). */
export async function registerTeam(id: string, ccId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, `/competitions/${id}?tab=entries&cat=${ccId}`), async () => {
    if (!can(u, 'CD_COMPETITION_ENTRY_PRV', 'WRITE') && !can(u, P, 'WRITE')) throw new Error('You cannot register teams');
    const c = await own(u, id);
    const st = registrationState(u, c);
    if (!st.open) throw new Error(st.why);
    const k = (await compCategories(c)).find((x) => String(x.id) === ccId);
    if (!k) throw new Error('Category not found');
    const cs = await categoryOpen(k);
    if (!cs.open || cs.fixtures) throw new Error(cs.why);
    const o = formObj(fd);
    const [t] = o.team_id ? await sql`select t.* from cmp_team t join cmp_competition_team ct on ct.team_id = t.id and ct.competition_id = ${id} where t.id = ${o.team_id}` : [];
    if (!t) throw new Error('Choose the team');
    const members = [...new Set(fd.getAll('member_ids').map(String).filter(Boolean))];
    const sub = o.sub_person_id || null;
    if (k.min_members && members.length < k.min_members) throw new Error(`${k.name} needs at least ${k.min_members} member(s)`);
    if (k.max_members && members.length > k.max_members) throw new Error(`${k.name} allows at most ${k.max_members} member(s)`);
    if (!members.length) throw new Error('Choose the team members');
    if (sub && members.includes(sub)) throw new Error('The substitute cannot also be a regular member');
    const [cnt] = await sql`select count(*)::int n from cmp_entry where comp_category_id = ${ccId} and team_id is not null and status_code <> 'WITHDRAWN'`;
    if (k.max_teams && cnt.n >= k.max_teams) throw new Error(`${k.name} is full (${k.max_teams} teams)`);
    const poolList = await registrableStudents(u, c);
    const pool = new Map(poolList.map((s) => [String(s.row.person_id), s]));
    const everyone = [...members, ...(sub ? [sub] : [])];
    if (everyone.some((p) => !pool.has(p))) throw new Error('You can add only your own students');
    // the category rules apply to every member and the substitute
    const rules = (await sql`select field_code, operator, value from cmp_category_rule where category_id = ${k.category_id}`) as unknown as Rule[];
    if (rules.length) {
      const describe = await ruleNamer(u.enterpriseId);
      const bad = everyone.map((p) => ({ s: pool.get(p)!, e: eligible(rules, pool.get(p)!.facts, describe) })).filter((x) => !x.e.ok);
      if (bad.length) throw new Error(`Not eligible for ${k.name}: ${bad.map((x) => `${x.s.row.full_name} (${x.e.why.join('; ')})`).join(', ')}`);
    }
    const [busy] = await sql`select (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = m.person_id order by effective_start_date desc limit 1) name, t.name team
      from cmp_entry_member m join cmp_entry e on e.id = m.entry_id join cmp_team t on t.id = e.team_id
      where e.comp_category_id = ${ccId} and e.status_code <> 'WITHDRAWN' and m.person_id in ${sql(everyone)} limit 1`;
    if (busy) throw new Error(`${busy.name} is already in ${busy.team} in ${k.name}`);
    let fees = 0;
    await sql.begin(async (tx) => {
      const [dup] = await tx`select 1 from cmp_entry where comp_category_id = ${ccId} and team_id = ${t.id} and status_code <> 'WITHDRAWN'`;
      if (dup) throw new Error(`${t.name} is already registered in ${k.name}`);
      await tx`delete from cmp_entry where comp_category_id = ${ccId} and team_id = ${t.id} and status_code = 'WITHDRAWN'`;
      const [en] = await tx`insert into cmp_entry (comp_category_id, team_id, sub_person_id, registered_by) values (${ccId}, ${t.id}, ${sub}, ${u.username}) returning id`;
      for (const m of members) await tx`insert into cmp_entry_member (entry_id, person_id) values (${en.id}, ${m})`;
      if (sub) await tx`insert into cmp_entry_member (entry_id, person_id, substitute_flag) values (${en.id}, ${sub}, 'Y')`;
      // team fee: charged to each member (and the substitute)
      for (const m of [...members, ...(sub ? [sub] : [])]) if (await feeFor(tx as unknown as typeof sql, u, c, k, m, String(en.id))) fees++;
    });
    return { msg: `${t.name} registered in ${k.name} with ${members.length} member(s)${sub ? ' and a substitute' : ''}${fees ? ` · fee added for ${fees} student(s)` : ''}.` };
  });
}

/** Withdraw entries; unpaid competition fees are cancelled. */
export async function withdrawEntries(id: string, ccId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, `/competitions/${id}?tab=entries&cat=${ccId}`), async () => {
    const c = await own(u, id);
    const st = registrationState(u, c);
    if (!st.open) throw new Error(st.why);
    const ids = fd.getAll('entry_ids').map(String);
    if (!ids.length) throw new Error('Tick the entries to withdraw');
    const mine = can(u, P, 'WRITE') ? null : new Set((await registrableStudents(u, c)).map((s) => String(s.row.person_id)));
    let n = 0, paid = 0, busy = 0;
    await sql.begin(async (tx) => {
      for (const e of await tx`select * from cmp_entry where id in ${tx(ids)} and comp_category_id = ${ccId} and status_code = 'REGISTERED'`) {
        if (mine && ((e.person_id && !mine.has(String(e.person_id))) || e.guest_id)) continue; // guests: organisers only
        const [used] = await tx`select 1 from cmp_bout where red_entry_id = ${e.id} or blue_entry_id = ${e.id} union all select 1 from cmp_skill_score where entry_id = ${e.id} limit 1`;
        if (used) { busy++; continue; }
        // all demands raised for this entry (team: one per member)
        for (const d of await tx`select id from fee_demand where source_type = 'COMPETITION' and source_id = ${String(c.id)} and cancelled_flag = 'N'
            and (id = ${e.fee_demand_id ?? 0} or person_id in (select person_id from cmp_entry_member where entry_id = ${e.id}) or person_id = ${e.person_id ?? 0})
            and description like ${'%' + ((await tx`select k.name from cmp_comp_category cc join cmp_category k on k.id = cc.category_id where cc.id = ${ccId}`)[0]?.name ?? '') + '%'}`)
          if (!(await cancelDemandIfUnpaid(tx as any, String(d.id)))) paid++;
        await tx`update cmp_entry set status_code = 'WITHDRAWN' where id = ${e.id}`;
        n++;
      }
    });
    return { msg: `${n} entr${n === 1 ? 'y' : 'ies'} withdrawn${paid ? ` · ${paid} fee(s) were already paid – refund them from Fees` : n ? ' · unpaid fees cancelled' : ''}${busy ? ` · ${busy} not withdrawn – already in the fixtures or evaluated` : ''}.` };
  });
}


// ------------------------------------------------------------------ guest participants (other schools)
/** Register guest participants (students of other schools) in a category – organisers / guest managers only. */
export async function registerGuests(id: string, ccId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, `/competitions/${id}?tab=entries&cat=${ccId}`), async () => {
    if (!can(u, P, 'WRITE') && !can(u, 'CD_COMPETITION_GUEST_PRV', 'WRITE')) throw new Error('You cannot register guest participants');
    const c = await own(u, id);
    const st = registrationState({ ...u, privs: { ...u.privs, CD_COMPETITION_PRV: 3 } } as SessionUser, c);
    if (!st.open) throw new Error(st.why);
    const k = (await compCategories(c)).find((x) => String(x.id) === ccId);
    if (!k) throw new Error('Category not found');
    if (k.competition_type === 'TEAM') throw new Error('Guests can be registered in individual categories');
    const cs = await categoryOpen(k);
    if (!cs.open) throw new Error(cs.why);
    if (cs.fixtures && k.process_code !== 'SKILL') throw new Error(cs.why);
    const ids = fd.getAll('guest_ids').map(String);
    if (!ids.length) throw new Error('Tick the guest participants to register');
    const rules = (await sql`select field_code, operator, value from cmp_category_rule where category_id = ${k.category_id}`) as unknown as Rule[];
    const describe = await ruleNamer(u.enterpriseId);
    const guests = await sql`select * from cmp_guest where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' and id in ${sql(ids)}`;
    let n = 0;
    await sql.begin(async (tx) => {
      for (const g of guests) {
        const e = guestEligible(rules, g, c.start_date, describe);
        if (!e.ok) throw new Error(`${g.full_name} cannot enter ${k.name}: ${e.why.join('; ')}`);
        const [dup] = await tx`select 1 from cmp_entry where comp_category_id = ${ccId} and guest_id = ${g.id} and status_code <> 'WITHDRAWN'`;
        if (dup) continue;
        await tx`delete from cmp_entry where comp_category_id = ${ccId} and guest_id = ${g.id} and status_code = 'WITHDRAWN'`;
        await tx`insert into cmp_entry (comp_category_id, guest_id, fee_amount, registered_by) values (${ccId}, ${g.id}, ${k.fee ? Number(k.fee) : null}, ${u.username})`;
        n++;
      }
    });
    return { msg: `${n} guest participant(s) registered in ${k.name}${k.fee ? ` · fee ${money(k.fee)} each, payable by their school` : ''}.` };
  });
}

/** A payment from another school for its guests' entry fees. */
export async function recordSchoolPayment(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, `/competitions/${id}?tab=guests`), async () => {
    const c = await own(u, id);
    const o = formObj(fd);
    const amount = Number(o.amount);
    if (!(amount > 0)) throw new Error('Enter the amount received');
    const [sc] = o.school_id ? await sql`select id, name from cmp_school where id = ${o.school_id} and enterprise_id = ${u.enterpriseId}` : [];
    if (!sc) throw new Error('Choose the school');
    const date = o.payment_date && /^\d{4}-\d{2}-\d{2}$/.test(o.payment_date) ? o.payment_date : todayISO();
    await sql`insert into cmp_school_payment (competition_id, school_id, amount, payment_date, mode, reference, created_by) values (${c.id}, ${sc.id}, ${amount}, ${date}, ${o.mode || 'CASH'}, ${o.reference}, ${u.username})`;
    return { msg: `${money(amount)} received from ${sc.name}.` };
  });
}
