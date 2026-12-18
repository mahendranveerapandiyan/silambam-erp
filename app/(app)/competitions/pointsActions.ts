'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { pointsConfig, TIE_BREAKS } from '@/lib/pointsTable';

async function comp(id: string) {
  const u = await requirePriv('CD_COMPETITION_PRV', 'WRITE');
  const [c] = await sql`select * from cmp_competition where id = ${id} and enterprise_id = ${u.enterpriseId}`;
  if (!c) throw new Error('Competition not found');
  return { u, c };
}

/** Points table settings: win / draw / loss points, fair play, match limit, net average, tie-breaks, categories. */
export async function savePointsConfig(id: string, fd: FormData) {
  const { u } = await comp(id);
  await act(backOf(fd, `/competitions/${id}?tab=points`), async () => {
    const o = formObj(fd);
    const tb = [1, 2, 3, 4, 5].map((i) => o[`tb${i}`]).filter((x): x is string => !!x && TIE_BREAKS.some(([k]) => k === x));
    const cfg = pointsConfig({
      win: o.win, draw: o.draw, loss: o.loss, bye_win: o.bye_win === 'Y',
      placement: { first: o.place1, second: o.place2, third: o.place3 },
      participation: { points: o.part_points, max_per_player: o.part_max },
      overplay: { max_matches: o.op_max ?? '', penalty: o.op_penalty, exclude_last_rounds: o.op_exclude },
      auction_marks: o.auction_marks === 'Y', conduct_default: o.conduct_default, net_average: o.net_average, tie_breaks: tb,
      categories: fd.getAll('cat').map(String),
    });
    if (cfg.overplay.penalty > 0) throw new Error('The match-limit penalty must be 0 or negative (e.g. -0.2)');
    await sql`update cmp_competition set points_config = ${cfg as any}, last_updated_by = ${u.username}, last_update_date = now() where id = ${id}`;
    return { msg: 'Points table settings saved.' };
  });
}

/** A fair play mark (conduct, or any manual plus / minus) for a team. */
export async function addFairplay(id: string, fd: FormData) {
  const { u } = await comp(id);
  await act(backOf(fd, `/competitions/${id}?tab=points`), async () => {
    const o = formObj(fd);
    const pts = Number(o.points);
    if (!o.team_id || !o.reason || !o.points || Number.isNaN(pts)) throw new Error('Choose the team and enter the points and the reason');
    await sql`insert into cmp_fairplay ${sql({ competition_id: id, team_id: o.team_id, points: pts, reason: o.reason, source_code: o.source === 'MANUAL' ? 'MANUAL' : 'CONDUCT', created_by: u.username })}`;
    return { msg: 'Fair play mark recorded.' };
  });
}

export async function deleteFairplay(id: string, markId: string, fd: FormData) {
  await comp(id);
  await act(backOf(fd, `/competitions/${id}?tab=points`), async () => {
    const [m] = await sql`delete from cmp_fairplay where id = ${markId} and competition_id = ${id} and auction_id is null returning id`;
    if (!m) throw new Error('Auction marks are removed on the auction (Fair Play Marks)');
    return { msg: 'Mark removed.' };
  });
}

/** The team each individual entrant plays for (when there is no auction, or to correct it). */
export async function savePlayTeams(id: string, fd: FormData) {
  await comp(id);
  await act(backOf(fd, `/competitions/${id}?tab=points`), async () => {
    const o = formObj(fd);
    const ents = await sql`select e.id from cmp_entry e join cmp_comp_category cc on cc.id = e.comp_category_id where cc.competition_id = ${id} and e.team_id is null`;
    let n = 0;
    for (const e of ents) {
      const k = `pt_${e.id}`;
      if (!(k in o) && !fd.has(k)) continue;
      const v = o[k] || null;
      if (v) { const [t] = await sql`select 1 from cmp_competition_team where competition_id = ${id} and team_id = ${v}`; if (!t) continue; }
      await sql`update cmp_entry set play_team_id = ${v} where id = ${e.id}`;
      n++;
    }
    return { msg: `Teams saved for ${n} entrant(s).` };
  });
}
