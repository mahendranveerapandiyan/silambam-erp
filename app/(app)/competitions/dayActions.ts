'use server';
import { sql } from '@/lib/db';
import { requireUser, can, type SessionUser } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { notify } from '@/lib/notifications';
import { categoryDay, canScore, entriesOf, startStage, makeRound, closeStage, finishCategory, showsSkill, type Day } from '@/lib/cmpDay';
import { skillMark, skillTotal, carried, carriesSkill } from '@/lib/cmpConfig';

const dayUrl = (d: Day) => `/competitions/${d.k.competition_id}/day/${d.k.id}`;

async function load(u: SessionUser, ccId: string, organiserOnly = false) {
  const d = await categoryDay(ccId, u.enterpriseId);
  if (!d) throw new Error('Category not found');
  if (organiserOnly ? !can(u, 'CD_COMPETITION_PRV', 'WRITE') : !(await canScore(u, d))) throw new Error('You are not assigned to score this category');
  if (!['PUBLISHED', 'IN_PROGRESS', 'COMPLETED'].includes(d.k.comp_status)) throw new Error('The competition is not published');
  return d;
}

/** Slot numbers (and seeds) entered on the day; the list is then shown in slot order. */
export async function saveSlots(ccId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, `/competitions`), async () => {
    const d = await load(u, ccId);
    if (Number(d.k.current_stage) > 1 || (await sql`select 1 from cmp_bout where comp_category_id = ${ccId} limit 1`).length) throw new Error('Fixtures are made – slot numbers can no longer change');
    const o = formObj(fd);
    const entries = await entriesOf(ccId);
    const seen = new Map<number, string>();
    for (const e of entries) {
      const v = o[`slot_${e.id}`], s = o[`seed_${e.id}`];
      const slot = v ? Number(v) : null, seed = s ? Number(s) : null;
      if (slot !== null && !(Number.isInteger(slot) && slot > 0)) throw new Error(`${e.name}: the slot number must be a whole number above 0`);
      if (slot !== null) { if (seen.has(slot)) throw new Error(`Slot ${slot} is given to both ${seen.get(slot)} and ${e.name}`); seen.set(slot, e.name); }
      await sql`update cmp_entry set slot_no = ${slot}, seed_no = ${seed !== null && Number.isFinite(seed) ? seed : null} where id = ${e.id}`;
    }
    return { to: dayUrl(d), msg: `Slot numbers saved – participants rearranged in slot order (${seen.size} of ${entries.length} have a slot).` };
  });
}

export async function startFixtures(ccId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, '/competitions'), async () => {
    const d = await load(u, ccId);
    if ((await sql`select 1 from cmp_bout where comp_category_id = ${ccId} limit 1`).length) throw new Error('Fixtures are already made');
    const r = await startStage(d, 1);
    const st = d.stages[0];
    if (st.format === 'KNOCKOUT') { const fresh = (await categoryDay(ccId, u.enterpriseId))!; const m = await makeRound(fresh, 1, formObj(fd).bye_entry); return { to: dayUrl(d), msg: `${st.name}: round 1 made – ${m.bouts} bout(s)${m.bye ? ', 1 bye' : ''}.` }; }
    return { to: dayUrl(d), msg: `${st.name}: ${r.entrants} participants in ${r.groups} group(s) – every pair meets once.` };
  });
}

export async function nextRound(ccId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, '/competitions'), async () => {
    const d = await load(u, ccId);
    const m = await makeRound(d, Number(d.k.current_stage), formObj(fd).bye_entry);
    return { to: dayUrl(d), msg: `Round ${m.round} made – ${m.bouts} bout(s)${m.bye ? ' and a bye' : ''}${m.third ? ' (the final and the 3rd place match)' : ''}.` };
  });
}

export async function finishStage(ccId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, '/competitions'), async () => {
    const d = await load(u, ccId);
    const hasBouts = (await sql`select 1 from cmp_bout where comp_category_id = ${ccId} limit 1`).length > 0;
    if (!hasBouts) {
      // skills only: rank by skill score
      const ents = (await entriesOf(ccId)).filter((e) => showsSkill(d, e));
      const missing = ents.filter((e) => e.skill_done_flag !== 'Y');
      if (missing.length) throw new Error(`${missing.length} participant(s) are not fully evaluated yet`);
      await finishCategory(d);
    } else {
      const r = await closeStage(d);
      if (r.next) return { to: dayUrl(d), msg: `${r.qualifiers} participant(s) go through to ${d.stages.find((s) => s.stage_no === r.next)?.name}.` };
    }
    await announceResults(d, u.displayName);
    return { to: dayUrl(d), msg: `${d.k.name} is complete – positions are out.` };
  });
}

/** Tell participants (and parents) their position. */
async function announceResults(d: Day, actor: string) {
  const rows = await sql`select e.id, e.person_id, e.final_position, m.person_id member from cmp_entry e left join cmp_entry_member m on m.entry_id = e.id
    where e.comp_category_id = ${d.k.id} and e.final_position is not null and e.result_notified_at is null`;
  for (const r of rows) {
    const pid = r.person_id ?? r.member;
    if (!pid) continue;
    const users = (await sql`select id from user_account where person_id = ${pid} and active_flag = 'Y' union select a.user_id from user_student_access a join user_account ua on ua.id = a.user_id and ua.active_flag = 'Y' where a.person_id = ${pid}`).map((x) => String(x.id));
    const place = r.final_position === 1 ? '1st – Winner' : r.final_position === 2 ? '2nd – Runner-up' : r.final_position === 3 ? '3rd' : `${r.final_position}th`;
    await notify(sql, d.k.enterprise_id, users, { category: 'INFO', code: 'CMP_RESULT', vars: { person_id: pid, competition_name: d.k.competition_name, category: d.k.name, position: place }, link: '/portal', actor });
  }
  await sql`update cmp_entry set result_notified_at = now() where comp_category_id = ${d.k.id} and final_position is not null`;
}

// ------------------------------------------------------------------ skill score sheet
export async function saveSkillSheet(ccId: string, entryId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, '/competitions'), async () => {
    const d = await load(u, ccId);
    const [e] = await sql`select * from cmp_entry where id = ${entryId} and comp_category_id = ${ccId}`;
    if (!e || !d.cfg) throw new Error('Participant not found');
    if (Number(d.k.current_stage) > 1 && d.k.status_code === 'COMPLETED') throw new Error('The category is complete');
    const skills = d.cfg.skills.filter((s) => !e.skills?.length || e.skills.includes(s.key));
    const o = formObj(fd);
    const marks: number[] = []; let complete = true;
    await sql.begin(async (tx) => {
      for (const s of skills) {
        const scores: Record<string, number | null> = {};
        for (const x of s.sections) {
          const raw = o[`s_${s.key}_${x.key}`];
          const v = raw === null || raw === undefined || raw === '' ? null : Number(raw);
          if (v !== null) {
            if (!Number.isFinite(v)) throw new Error(`${s.name} › ${x.name}: enter a number`);
            if (x.input === 'RANGE' && (v < x.min || v > x.max)) throw new Error(`${s.name} › ${x.name}: must be between ${x.min} and ${x.max}`);
            if (x.input === 'LOV' && !x.values.some((lv) => lv.value === v)) throw new Error(`${s.name} › ${x.name}: choose a value from the list`);
          }
          scores[x.key] = v;
          await tx`insert into cmp_skill_score (entry_id, skill_key, section_key, score, entered_by) values (${entryId}, ${s.key}, ${x.key}, ${v}, ${u.username})
            on conflict (entry_id, stage_no, skill_key, section_key) do update set score = excluded.score, entered_by = excluded.entered_by, entered_at = now()`;
        }
        const neg = o[`n_${s.key}`] ? Number(o[`n_${s.key}`]) : 0, reason = o[`nr_${s.key}`] || null, time = o[`t_${s.key}`] ? Number(o[`t_${s.key}`]) : null;
        if (s.negative.enabled) {
          if (!Number.isFinite(neg) || (neg !== 0 && (neg < s.negative.min || neg > s.negative.max))) throw new Error(`${s.name}: negative marks must be between ${s.negative.min} and ${s.negative.max}`);
          if (neg > 0 && s.negative.reason_required && !reason) throw new Error(`${s.name}: choose the reason for the negative marks`);
        }
        await tx`insert into cmp_skill_score (entry_id, skill_key, section_key, negative, negative_reason, time_taken_sec, entered_by) values (${entryId}, ${s.key}, '_neg', ${s.negative.enabled ? neg : null}, ${reason}, ${time}, ${u.username})
          on conflict (entry_id, stage_no, skill_key, section_key) do update set negative = excluded.negative, negative_reason = excluded.negative_reason, time_taken_sec = excluded.time_taken_sec, entered_by = excluded.entered_by, entered_at = now()`;
        const m = skillMark(s, scores, neg);
        if (m === null) complete = false; else marks.push(m);
      }
      await tx`update cmp_entry set skill_score = ${complete ? skillTotal(d.cfg!, marks) : null}, skill_done_flag = ${complete ? 'Y' : 'N'} where id = ${entryId}`;
      await tx`update cmp_comp_category set status_code = 'RUNNING' where id = ${ccId} and status_code = 'OPEN'`;
      await tx`update cmp_competition set status_code = 'IN_PROGRESS' where id = ${d.k.competition_id} and status_code = 'PUBLISHED'`;
    });
    const total = skillTotal(d.cfg!, marks);
    return { to: o._stay ? `/competitions/${d.k.competition_id}/skill/${entryId}${o._stay !== '1' ? `#${o._stay}` : ''}` : dayUrl(d), msg: complete ? `Saved – skill score ${total} (${d.cfg!.skill_total === 'AVERAGE' ? 'average' : 'sum'} of ${marks.length} skill${marks.length === 1 ? '' : 's'}).` : `Saved – some sections are still empty${marks.length ? ` (${marks.length} of ${skills.length} skills complete)` : ''}.` };
  });
}

// ------------------------------------------------------------------ bout score sheet
export async function saveBout(ccId: string, boutId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, '/competitions'), async () => {
    const d = await load(u, ccId);
    const [b] = await sql`select * from cmp_bout where id = ${boutId} and comp_category_id = ${ccId}`;
    if (!b || b.bye_flag === 'Y') throw new Error('Bout not found');
    const [later] = await sql`select 1 from cmp_bout where comp_category_id = ${ccId} and stage_no = ${b.stage_no} and round_no > ${b.round_no} limit 1`;
    const stageFormat = d.stages.find((s) => s.stage_no === b.stage_no)?.format ?? 'KNOCKOUT';
    if ((later && stageFormat === 'KNOCKOUT') || Number(d.k.current_stage) > Number(b.stage_no)) throw new Error('The next round is already made – this bout can no longer change');
    const sp = d.cfg!.sparring;
    const o = formObj(fd);
    const ents = new Map((await sql`select id, skill_score, team_id from cmp_entry where id in ${sql([b.red_entry_id, b.blue_entry_id])}`).map((r) => [String(r.id), r]));
    const seq = carriesSkill(d.process, d.cfg);
    // option based: each side's competing method is chosen in the arena and its skill(s) scored on this sheet
    const opt = d.process === 'OPTION' ? optionSkills(d, fd, o) : null;
    if (opt && o.announce === '1') {
      for (const side of ['RED', 'BLUE'] as const) {
        const x = opt[side];
        if (!x.methods.length && d.cfg!.combine.mode !== 'CHOOSE') throw new Error(`${side === 'RED' ? sp.colors[0].name : sp.colors[1].name}: choose the competing method (the skill shown) first`);
        if (x.methods.length && x.total === null) throw new Error(`${side === 'RED' ? sp.colors[0].name : sp.colors[1].name}: score every section of ${x.methods.map((m) => d.cfg!.skills.find((s) => s.key === m)?.name).join(', ')} first`);
      }
    }
    const carry = (eid: string) => opt ? (d.cfg!.combine.carry === 'NONE' ? 0 : carried(d.cfg!.combine, opt[eid === String(b.red_entry_id) ? 'RED' : 'BLUE'].total))
      : seq ? carried(d.cfg!.combine, ents.get(eid)?.skill_score === null ? null : Number(ents.get(eid)?.skill_score)) : 0;
    const saveOpt = async (tx: any) => {
      if (!opt) return;
      await tx`delete from cmp_bout_skill where bout_id = ${boutId}`;
      for (const side of ['RED', 'BLUE'] as const) for (const r of opt[side].rows)
        await tx`insert into cmp_bout_skill (bout_id, side, skill_key, section_key, score, negative, negative_reason) values (${boutId}, ${side}, ${r.skill}, ${r.section}, ${r.score}, ${r.negative}, ${r.reason})`;
      await tx`update cmp_bout set red_methods = ${opt.RED.methods}, blue_methods = ${opt.BLUE.methods}, red_skill = ${opt.RED.total}, blue_skill = ${opt.BLUE.total} where id = ${boutId}`;
    };
    const subAllowed = sp.allow_sub && d.k.competition_type === 'TEAM';
    const sides = [['RED', String(b.red_entry_id)], ['BLUE', String(b.blue_entry_id)]] as const;
    const totals: Record<string, { regular: number; byExtra: number[]; negatives: number; warnings: number }> = {};
    const rowsToSave: { side: string; round: string; sub: string; points: number | null; negative: number | null; reason: string | null; warnings: number | null }[] = [];
    for (const [side, eid] of sides) {
      const t = { regular: carry(eid), byExtra: [] as number[], negatives: 0, warnings: 0 };
      let extraRun = 0;
      for (const r of sp.rounds) {
        let roundSum = 0;
        for (const sub of subAllowed ? ['N', 'Y'] : ['N']) {
          const k = `${side}_${r.key}_${sub}`;
          const p = o[`p_${k}`] ? Number(o[`p_${k}`]) : null, n = o[`n_${k}`] ? Number(o[`n_${k}`]) : null, w = o[`w_${k}`] ? Number(o[`w_${k}`]) : null, reason = o[`nr_${k}`] || null;
          if ([p, n, w].some((x) => x !== null && (!Number.isFinite(x) || x < 0))) throw new Error(`${side} – ${r.name}: points, negative marks and warnings must be 0 or more`);
          if (p !== null && sp.max_points_per_round > 0 && p > sp.max_points_per_round) throw new Error(`${side} – ${r.name}: at most ${sp.max_points_per_round} points a round`);
          if (n && !sp.negative.enabled) throw new Error('This template has no negative marks');
          if (n && sp.negative.max && n > sp.negative.max) throw new Error(`${side} – ${r.name}: at most ${sp.negative.max} negative marks a round`);
          if (n && sp.negative.reason_required && !reason) throw new Error(`${side} – ${r.name}: choose the reason for the negative marks`);
          if (p !== null || n !== null || w !== null) rowsToSave.push({ side, round: r.key, sub, points: p, negative: n, reason, warnings: w });
          roundSum += (p ?? 0) - (n ?? 0);
          t.negatives += n ?? 0; t.warnings += w ?? 0;
        }
        if (r.extra) { extraRun += roundSum; t.byExtra.push(extraRun); } else t.regular += roundSum;
      }
      totals[side] = t;
    }
    // disqualification: chosen, or too many warnings
    let dq = o.dq_side === 'RED' || o.dq_side === 'BLUE' ? o.dq_side : null;
    let dqReason = o.dq_reason || null;
    if (!dq && sp.warnings.enabled && sp.warnings.max > 0) for (const [side] of sides) if (totals[side].warnings >= sp.warnings.max) { dq = side; dqReason = 'WARNINGS'; }
    if (dq && !dqReason) throw new Error('Choose the reason for the disqualification');
    // scores only (the bout goes on): no winner yet – the winner is announced with the “Announce winner” button
    if (o.announce !== '1') {
      const sum = (t: typeof totals.RED) => t.regular + (t.byExtra.length ? t.byExtra[t.byExtra.length - 1] : 0);
      const rt = sum(totals.RED), bt = sum(totals.BLUE);
      await sql.begin(async (tx) => {
        await tx`delete from cmp_bout_score where bout_id = ${boutId}`;
        for (const r of rowsToSave) await tx`insert into cmp_bout_score (bout_id, side, round_key, sub_flag, points, negative, negative_reason, warnings) values (${boutId}, ${r.side}, ${r.round}, ${r.sub}, ${r.points}, ${r.negative}, ${r.reason}, ${r.warnings})`;
        await saveOpt(tx);
        await tx`update cmp_bout set status_code = 'LIVE', red_total = ${rt}, blue_total = ${bt}, winner_entry_id = null, draw_flag = 'N', decided_by = null, tie_break_code = null,
          disqualified_entry_id = ${dq ? (dq === 'RED' ? b.red_entry_id : b.blue_entry_id) : null}, disqualify_reason = ${dq ? dqReason : null}, started_at = coalesce(started_at, now()), scored_by = ${u.username}, scored_at = now() where id = ${boutId}`;
        await tx`update cmp_entry set status_code = 'REGISTERED' where id in ${tx([b.red_entry_id, b.blue_entry_id])} and status_code in ('ELIMINATED', 'DISQUALIFIED')`;
        await tx`update cmp_comp_category set status_code = 'RUNNING' where id = ${ccId} and status_code = 'OPEN'`;
        await tx`update cmp_competition set status_code = 'IN_PROGRESS' where id = ${d.k.competition_id} and status_code = 'PUBLISHED'`;
      });
      const lead = rt === bt ? 'level' : `${rt > bt ? sp.colors[0].name : sp.colors[1].name} leads by ${Math.abs(Math.round((rt - bt) * 100) / 100)}`;
      return { to: `/competitions/${d.k.competition_id}/bout/${boutId}`, msg: `Scores saved – ${rt} : ${bt} (${lead}). Press “Announce winner” when the bout is over.` };
    }
    const R = totals.RED, Bl = totals.BLUE;
    let winner: string | null = null, decided = 'POINTS', tie: string | null = null, draw = false;
    let redTotal = R.regular, blueTotal = Bl.regular;
    if (dq) { winner = dq === 'RED' ? 'BLUE' : 'RED'; decided = 'DISQUALIFICATION'; }
    else if (R.regular !== Bl.regular) winner = R.regular > Bl.regular ? 'RED' : 'BLUE';
    else {
      // tied: extra rounds, one at a time (only those played)
      for (let i = 0; i < Math.max(R.byExtra.length, Bl.byExtra.length); i++) {
        const rr = R.regular + (R.byExtra[i] ?? R.byExtra[R.byExtra.length - 1] ?? 0), bb = Bl.regular + (Bl.byExtra[i] ?? Bl.byExtra[Bl.byExtra.length - 1] ?? 0);
        const played = rowsToSave.some((x) => x.round === sp.rounds.filter((r) => r.extra)[i]?.key);
        if (!played) break;
        redTotal = rr; blueTotal = bb;
        if (rr !== bb) { winner = rr > bb ? 'RED' : 'BLUE'; decided = 'EXTRA_ROUND'; break; }
      }
      if (!winner) {
        if (stageFormat === 'POINTS' && o.tie_winner !== 'RED' && o.tie_winner !== 'BLUE') { draw = true; decided = 'DRAW'; }
        else {
          if (o.tie_winner !== 'RED' && o.tie_winner !== 'BLUE') throw new Error(`The bout is tied – play the extra rounds, then decide by ${sp.tie_breaks.join(' / ').toLowerCase()} and choose the winner`);
          tie = o.tie_method && sp.tie_breaks.includes(o.tie_method) ? o.tie_method : sp.tie_breaks[0] ?? 'TOSS';
          winner = o.tie_winner; decided = 'TIE_BREAK';
        }
      }
    }
    const winId = winner === 'RED' ? String(b.red_entry_id) : winner === 'BLUE' ? String(b.blue_entry_id) : null;
    const loseId = winner === 'RED' ? String(b.blue_entry_id) : winner === 'BLUE' ? String(b.red_entry_id) : null;
    await sql.begin(async (tx) => {
      await tx`delete from cmp_bout_score where bout_id = ${boutId}`;
      for (const r of rowsToSave) await tx`insert into cmp_bout_score (bout_id, side, round_key, sub_flag, points, negative, negative_reason, warnings) values (${boutId}, ${r.side}, ${r.round}, ${r.sub}, ${r.points}, ${r.negative}, ${r.reason}, ${r.warnings})`;
      await saveOpt(tx);
      await tx`update cmp_bout set status_code = 'DONE', red_total = ${redTotal}, blue_total = ${blueTotal}, winner_entry_id = ${winId}, draw_flag = ${draw ? 'Y' : 'N'}, decided_by = ${decided}, tie_break_code = ${tie},
        disqualified_entry_id = ${dq ? (dq === 'RED' ? b.red_entry_id : b.blue_entry_id) : null}, disqualify_reason = ${dq ? dqReason : null}, scored_by = ${u.username}, scored_at = now() where id = ${boutId}`;
      // knockout: the loser is out (a correction can bring them back)
      await tx`update cmp_entry set status_code = 'REGISTERED' where id in ${tx([b.red_entry_id, b.blue_entry_id])} and status_code in ('ELIMINATED', 'DISQUALIFIED')`;
      if (stageFormat === 'KNOCKOUT' && loseId) await tx`update cmp_entry set status_code = ${dq ? 'DISQUALIFIED' : 'ELIMINATED'} where id = ${loseId}`;
      await tx`update cmp_competition set status_code = 'IN_PROGRESS' where id = ${d.k.competition_id} and status_code = 'PUBLISHED'`;
    });
    const name = (s: string | null) => (s === 'RED' ? sp.colors[0].name : s === 'BLUE' ? sp.colors[1].name : '');
    return { to: dayUrl(d), msg: draw ? `Draw ${redTotal} – ${blueTotal}.` : `${name(winner)} wins${decided === 'DISQUALIFICATION' ? ' (opponent disqualified)' : decided === 'TIE_BREAK' ? ` on ${(tie ?? 'tie-break').toLowerCase()}` : decided === 'EXTRA_ROUND' ? ' in the extra round' : ''} – ${redTotal} : ${blueTotal}.` };
  });
}

/** Organisers: delete a category's fixtures (and results) to make them again – skill scores are kept. */
export async function resetFixtures(ccId: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, '/competitions'), async () => {
    const d = await load(u, ccId, true);
    await sql.begin(async (tx) => {
      await tx`delete from cmp_bout where comp_category_id = ${ccId}`;
      await tx`delete from cmp_stage_entrant where comp_category_id = ${ccId}`;
      await tx`update cmp_entry set status_code = 'REGISTERED', final_position = null, result_notified_at = null where comp_category_id = ${ccId} and status_code <> 'WITHDRAWN'`;
      await tx`update cmp_comp_category set status_code = 'OPEN', current_stage = 1, stage_done_flag = 'N' where id = ${ccId}`;
    });
    return { to: dayUrl(d), msg: `${d.k.name}: fixtures and results deleted – slot numbers can be changed and the fixtures made again.` };
  });
}

/** Option based: read each side's chosen skill(s) and their section scores from the bout sheet; work out the skill score. */
function optionSkills(d: Day, fd: FormData, o: Record<string, string | null>) {
  const cfg = d.cfg!;
  const out = {} as Record<'RED' | 'BLUE', { methods: string[]; total: number | null; rows: { skill: string; section: string; score: number | null; negative: number | null; reason: string | null }[] }>;
  for (const side of ['RED', 'BLUE'] as const) {
    let methods = fd.getAll(`m_${side}`).map(String).filter((m) => cfg.skills.some((s) => s.key === m));
    if (!cfg.combine.multiple_skills) methods = methods.slice(0, 1);
    const rows: { skill: string; section: string; score: number | null; negative: number | null; reason: string | null }[] = [];
    const marks: number[] = []; let complete = true;
    for (const key of methods) {
      const s = cfg.skills.find((x) => x.key === key)!;
      const scores: Record<string, number | null> = {};
      for (const x of s.sections) {
        const raw = o[`bs_${side}_${key}_${x.key}`];
        const v = raw === null || raw === undefined || raw === '' ? null : Number(raw);
        if (v !== null && (!Number.isFinite(v) || (x.input === 'RANGE' && (v < x.min || v > x.max)) || (x.input === 'LOV' && !x.values.some((lv) => lv.value === v))))
          throw new Error(`${side} – ${s.name} › ${x.name}: ${x.input === 'RANGE' ? `between ${x.min} and ${x.max}` : 'choose from the list'}`);
        scores[x.key] = v;
        rows.push({ skill: key, section: x.key, score: v, negative: null, reason: null });
      }
      const neg = o[`bn_${side}_${key}`] ? Number(o[`bn_${side}_${key}`]) : 0, reason = o[`bnr_${side}_${key}`] || null;
      if (s.negative.enabled && neg && (neg < s.negative.min || neg > s.negative.max)) throw new Error(`${side} – ${s.name}: negative marks between ${s.negative.min} and ${s.negative.max}`);
      if (s.negative.enabled && neg > 0 && s.negative.reason_required && !reason) throw new Error(`${side} – ${s.name}: choose the reason for the negative marks`);
      rows.push({ skill: key, section: '_neg', score: null, negative: s.negative.enabled ? neg : null, reason });
      const m = skillMark(s, scores, neg);
      if (m === null) complete = false; else marks.push(m);
    }
    out[side] = { methods, total: methods.length && complete ? skillTotal(cfg, marks) : methods.length ? null : 0, rows };
  }
  return out;
}

/** How the skill scores of a category are shown: exact (2 decimals), rounded, or rounded up (display only – ranking uses the exact scores). */
export async function setScoreDisplay(ccId: string, mode: string, fd: FormData) {
  const u = await requireUser();
  await act(backOf(fd, '/competitions'), async () => {
    const d = await load(u, ccId);
    if (!['EXACT', 'ROUND', 'UP'].includes(mode)) throw new Error('Choose how to show the scores');
    await sql`update cmp_comp_category set score_display = ${mode} where id = ${ccId}`;
    return { to: dayUrl(d), msg: mode === 'EXACT' ? 'Scores are shown with 2 decimals.' : mode === 'ROUND' ? 'Scores are shown rounded to whole numbers.' : 'Scores are shown rounded up to the next whole number.' };
  });
}
