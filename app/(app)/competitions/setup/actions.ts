'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { imageToPng } from '@/lib/images';
import { CATEGORY_FIELDS, OPERATORS } from '@/lib/tournament';
import { sanitizeConfig, configProblems, defaultConfig, PROCESSES } from '@/lib/cmpConfig';

const P = 'CD_COMPETITION_SETUP_PRV';
const yn = (v: string | null) => (v === 'N' ? 'N' : 'Y');
const int = (v: string | null | undefined) => (v == null || v === '' ? null : Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : NaN);

async function ownSport(enterpriseId: string, id: string | null) {
  const [s] = id ? await sql`select * from cmp_sport where id = ${id} and enterprise_id = ${enterpriseId}` : [];
  if (!s) throw new Error('Choose the sport');
  return s;
}

// ------------------------------------------------------------------ sports
export async function saveSport(id: string | null, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, '/competitions/setup'), async () => {
    const o = formObj(fd);
    if (!o.name) throw new Error('Enter the sport name');
    const code = (o.code || o.name).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);
    if (id) {
      const [s] = await sql`update cmp_sport set name = ${o.name}, description = ${o.description}, active_flag = ${yn(o.active_flag)}, last_updated_by = ${u.username}, last_update_date = now()
        where id = ${id} and enterprise_id = ${u.enterpriseId} returning name`;
      if (!s) throw new Error('Sport not found');
      return { msg: `${o.name} saved.` };
    }
    const [dup] = await sql`select 1 from cmp_sport where enterprise_id = ${u.enterpriseId} and code = ${code}`;
    if (dup) throw new Error(`A sport with code ${code} already exists`);
    const [s] = await sql`insert into cmp_sport (enterprise_id, code, name, description, created_by, last_updated_by) values (${u.enterpriseId}, ${code}, ${o.name}, ${o.description}, ${u.username}, ${u.username}) returning id`;
    // every sport starts with the six standard levels – rename or add as needed
    for (const [n, name] of [[1, 'Intra-School'], [2, 'Inter-School'], [3, 'Zone Level'], [4, 'State Level'], [5, 'National Level'], [6, 'International Level']] as const)
      await sql`insert into cmp_level (sport_id, level_no, name) values (${s.id}, ${n}, ${name})`;
    return { msg: `${o.name} added with the six standard competition levels.` };
  });
}

// ------------------------------------------------------------------ arenas / teams
export async function saveArena(id: string | null, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, '/competitions/setup?tab=arenas'), async () => {
    const o = formObj(fd);
    const s = await ownSport(u.enterpriseId, o.sport_id);
    if (!o.name) throw new Error('Enter the arena name');
    const v = { sport_id: s.id, name: o.name, location: o.location, description: o.description, active_flag: yn(o.active_flag), last_updated_by: u.username, last_update_date: new Date() };
    if (id) await sql`update cmp_arena set ${sql(v)} where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    else await sql`insert into cmp_arena ${sql({ ...v, enterprise_id: u.enterpriseId, created_by: u.username })}`;
    return { msg: `Arena ${o.name} saved for ${s.name}.` };
  });
}

export async function saveTeam(id: string | null, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, '/competitions/setup?tab=teams'), async () => {
    const o = formObj(fd);
    const s = await ownSport(u.enterpriseId, o.sport_id);
    if (!o.name) throw new Error('Enter the team name');
    const [dup] = await sql`select 1 from cmp_team where enterprise_id = ${u.enterpriseId} and sport_id = ${s.id} and lower(name) = lower(${o.name}) and id <> ${id ?? 0}`;
    if (dup) throw new Error(`There is already a ${s.name} team called ${o.name}`);
    const logo = await imageToPng(fd.get('logo'), 400);
    const v = { sport_id: s.id, name: o.name, code: o.code, colour: /^#[0-9a-f]{6}$/i.test(o.colour ?? '') ? o.colour : null, coach: o.coach, active_flag: yn(o.active_flag), last_updated_by: u.username, last_update_date: new Date(),
      ...(logo ? { logo_mime: logo.mime, logo_data: logo.data } : {}) };
    if (id) await sql`update cmp_team set ${sql(v)} where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    else await sql`insert into cmp_team ${sql({ ...v, enterprise_id: u.enterpriseId, created_by: u.username })}`;
    return { msg: `Team ${o.name} saved for ${s.name}.` };
  });
}

// ------------------------------------------------------------------ levels
export async function saveLevel(id: string | null, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, '/competitions/setup?tab=levels'), async () => {
    const o = formObj(fd);
    const s = await ownSport(u.enterpriseId, o.sport_id);
    const no = int(o.level_no);
    if (!o.name || !no) throw new Error('Enter the level number (1, 2, 3 …) and its name');
    const [dup] = await sql`select 1 from cmp_level where sport_id = ${s.id} and level_no = ${no} and id <> ${id ?? 0}`;
    if (dup) throw new Error(`${s.name} already has level ${no}`);
    if (id) await sql`update cmp_level set level_no = ${no}, name = ${o.name}, active_flag = ${yn(o.active_flag)} where id = ${id} and sport_id = ${s.id}`;
    else await sql`insert into cmp_level (sport_id, level_no, name) values (${s.id}, ${no}, ${o.name})`;
    return { msg: `Level ${no} – ${o.name} saved.` };
  });
}

// ------------------------------------------------------------------ categories
export async function saveCategory(id: string | null, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, '/competitions/setup/categories'), async () => {
    const o = formObj(fd);
    const s = await ownSport(u.enterpriseId, o.sport_id);
    if (!o.name) throw new Error('Enter the category name');
    const type = o.competition_type === 'TEAM' ? 'TEAM' : 'INDIVIDUAL';
    const [lv] = o.level_id ? await sql`select id from cmp_level where id = ${o.level_id} and sport_id = ${s.id}` : [];
    if (!lv) throw new Error('Choose the competition level');
    const nums = { min_teams: int(o.min_teams), max_teams: int(o.max_teams), min_members: int(o.min_members), max_members: int(o.max_members) };
    if (Object.values(nums).some((x) => Number.isNaN(x))) throw new Error('Team numbers must be whole numbers');
    if (type === 'TEAM') {
      if (!nums.min_teams || !nums.max_teams) throw new Error('A team category needs the minimum and maximum number of teams');
      if (nums.max_teams < nums.min_teams) throw new Error('Maximum teams cannot be below the minimum');
      if (nums.min_members && nums.max_members && nums.max_members < nums.min_members) throw new Error('Maximum members cannot be below the minimum');
    }
    const v = { sport_id: s.id, level_id: lv.id, competition_type: type, name: o.name, code: o.code, description: o.description, active_flag: yn(o.active_flag),
      ...(type === 'TEAM' ? nums : { min_teams: null, max_teams: null, min_members: null, max_members: null }), last_updated_by: u.username, last_update_date: new Date() };
    let cid = id;
    await sql.begin(async (tx) => {
      if (id) await tx`update cmp_category set ${tx(v)} where id = ${id} and enterprise_id = ${u.enterpriseId}`;
      else cid = String((await tx`insert into cmp_category ${tx({ ...v, enterprise_id: u.enterpriseId, created_by: u.username })} returning id`)[0].id);
      // rules: rows rule_field_N / rule_op_N / rule_value_N (team categories: every member must meet them)
      await tx`delete from cmp_category_rule where category_id = ${cid}`;
      for (let i = 0; i < 12; i++) {
        const f = o[`rule_field_${i}`], op = o[`rule_op_${i}`], val = (o[`rule_value_${i}`] ?? '').trim();
        if (!f) continue;
        if (!CATEGORY_FIELDS.some((x) => x.code === f) || !OPERATORS.some(([k]) => k === op)) throw new Error('Choose a field and a condition for each rule');
        if (!val) throw new Error(`Enter the value for the ${CATEGORY_FIELDS.find((x) => x.code === f)!.label} rule`);
        if (op === 'BETWEEN' && val.split(',').length !== 2) throw new Error('“between” needs two values, e.g. 8,10');
        await tx`insert into cmp_category_rule (category_id, field_code, operator, value) values (${cid}, ${f}, ${op}, ${val})`;
      }
    });
    return { to: '/competitions/setup/categories', msg: `Category ${o.name} saved.` };
  });
}

// ------------------------------------------------------------------ tournament types
export async function saveTournamentType(id: string | null, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, '/competitions/setup/tournament-types'), async () => {
    const o = formObj(fd);
    if (!o.name) throw new Error('Enter the name');
    const format = ['KNOCKOUT', 'POINTS', 'COMBINED'].includes(o.format ?? '') ? o.format! : null;
    if (!format) throw new Error('Choose knockout, points table or combined');
    const pts = { points_win: Number(o.points_win ?? 3), points_draw: Number(o.points_draw ?? 1), points_loss: Number(o.points_loss ?? 0) };
    const third = o.third_place === 'Y' ? 'Y' : 'N';
    if (Object.values(pts).some((x) => !Number.isFinite(x))) throw new Error('Points must be numbers');
    const stages: { name: string; format: string; groups: number | null; advance: number | null }[] = [];
    for (let i = 1; i <= 10; i++) {
      const name = (o[`st_name_${i}`] ?? '').trim();
      if (!name) continue;
      const f = format === 'COMBINED' ? (o[`st_format_${i}`] === 'POINTS' ? 'POINTS' : 'KNOCKOUT') : format;
      const groups = int(o[`st_groups_${i}`]), advance = int(o[`st_advance_${i}`]);
      if (Number.isNaN(groups) || Number.isNaN(advance)) throw new Error(`Level ${i}: groups and “go through” must be whole numbers`);
      stages.push({ name, format: f, groups: f === 'POINTS' ? groups || 1 : null, advance });
    }
    if (!stages.length) stages.push({ name: format === 'POINTS' ? 'Points Table' : 'Knockout', format: format === 'POINTS' ? 'POINTS' : 'KNOCKOUT', groups: format === 'POINTS' ? 1 : null, advance: null });
    if (format === 'COMBINED' && stages.length < 2) throw new Error('A combined tournament needs at least two levels (e.g. group stage, then knockout)');
    for (const [i, s] of stages.entries()) if (i < stages.length - 1 && !s.advance) throw new Error(`Level ${i + 1} (${s.name}): enter how many go through to the next level`);
    const code = (o.code || o.name).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);
    await sql.begin(async (tx) => {
      let tid = id;
      if (id) {
        const [t] = await tx`update cmp_tournament_type set ${tx({ name: o.name, format, description: o.description, ...pts, third_place_flag: third, active_flag: yn(o.active_flag), last_updated_by: u.username, last_update_date: new Date() })}
          where id = ${id} and enterprise_id = ${u.enterpriseId} returning id`;
        if (!t) throw new Error('Tournament type not found');
      } else {
        const [dup] = await tx`select 1 from cmp_tournament_type where enterprise_id = ${u.enterpriseId} and code = ${code}`;
        if (dup) throw new Error(`Code ${code} is already used`);
        tid = String((await tx`insert into cmp_tournament_type ${tx({ enterprise_id: u.enterpriseId, code, name: o.name, format, description: o.description, ...pts, third_place_flag: third, created_by: u.username, last_updated_by: u.username })} returning id`)[0].id);
      }
      await tx`delete from cmp_tournament_stage where type_id = ${tid}`;
      for (const [i, s] of stages.entries()) await tx`insert into cmp_tournament_stage (type_id, stage_no, name, format, groups_count, advance_count) values (${tid}, ${i + 1}, ${s.name}, ${s.format}, ${s.groups}, ${s.advance})`;
    });
    return { msg: `${o.name} saved with ${stages.length} level(s).` };
  });
}

// ------------------------------------------------------------------ evaluation templates
export async function createEvalTemplate(fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, '/competitions/setup/templates'), async () => {
    const o = formObj(fd);
    const s = await ownSport(u.enterpriseId, o.sport_id);
    if (!o.name) throw new Error('Enter the template name');
    if (!PROCESSES.some(([k]) => k === o.process_code)) throw new Error('Choose the evaluation process');
    const [t] = await sql`insert into cmp_eval_template (enterprise_id, sport_id, process_code, name, description, config, created_by, last_updated_by)
      values (${u.enterpriseId}, ${s.id}, ${o.process_code}, ${o.name}, ${o.description}, ${defaultConfig(o.process_code!) as any}, ${u.username}, ${u.username}) returning id`;
    return { to: `/competitions/setup/templates/${t.id}`, msg: `${o.name} created with a starting layout – change the skills / rounds as needed and save.` };
  });
}

export async function saveEvalTemplate(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, `/competitions/setup/templates/${id}`), async () => {
    const [t] = await sql`select * from cmp_eval_template where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    if (!t) throw new Error('Template not found');
    const o = formObj(fd);
    let raw: unknown;
    try { raw = JSON.parse(o.config ?? '{}'); } catch { throw new Error('The template could not be read – reload and try again'); }
    const cfg = sanitizeConfig(raw, t.process_code);
    const problems = configProblems(cfg, t.process_code);
    if (problems.length) throw new Error(problems.slice(0, 4).join(' · '));
    await sql`update cmp_eval_template set name = ${o.name || t.name}, description = ${o.description}, active_flag = ${yn(o.active_flag)}, config = ${cfg as any},
      last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    return { msg: `${o.name || t.name} saved.` };
  });
}

/** Delete a template that no competition uses. */
export async function deleteEvalTemplate(id: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, `/competitions/setup/templates/${id}`), async () => {
    const [t] = await sql`select name from cmp_eval_template where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    if (!t) throw new Error('Template not found');
    const used = await sql`select distinct c.name from cmp_competition c where c.eval_template_id = ${id}
      union select distinct c.name from cmp_comp_category cc join cmp_competition c on c.id = cc.competition_id where cc.eval_template_id = ${id}`;
    if (used.length) throw new Error(`${t.name} is used by ${used.map((r) => r.name).join(', ')} – it cannot be deleted (make it inactive instead)`);
    await sql`delete from cmp_eval_template where id = ${id}`;
    return { to: '/competitions/setup/templates', msg: `${t.name} deleted.` };
  });
}
