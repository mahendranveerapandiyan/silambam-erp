import 'server-only';
import { sql } from './db';
import { can, type SessionUser } from './auth';

/* Competitions: shared server helpers. */

export const COMP_TYPES: [string, string][] = [['INDIVIDUAL', 'Individual sport'], ['TEAM', 'Team sport']];
export const typeLabel = (k: string) => COMP_TYPES.find((x) => x[0] === k)?.[1] ?? k;

export const canSetup = (u: SessionUser) => can(u, 'CD_COMPETITION_SETUP_PRV', 'WRITE');
export const canManage = (u: SessionUser) => can(u, 'CD_COMPETITION_PRV', 'WRITE');

const LEVELS: [number, string][] = [[1, 'Intra-School'], [2, 'Inter-School'], [3, 'Zone Level'], [4, 'State Level'], [5, 'National Level'], [6, 'International Level']];

/** Silambam, its levels and the three tournament types – for schools set up after the module was added. */
export async function ensureSeeds(enterpriseId: string) {
  const [s] = await sql`select id from cmp_sport where enterprise_id = ${enterpriseId} and code = 'SILAMBAM'`;
  if (s) return;
  await sql.begin(async (tx) => {
    const [sp] = await tx`insert into cmp_sport (enterprise_id, code, name, description, seeded_flag, created_by) values (${enterpriseId}, 'SILAMBAM', 'Silambam', 'Tamil stick martial art', 'Y', 'SYSTEM')
      on conflict (enterprise_id, code) do update set code = excluded.code returning id`;
    for (const [n, name] of LEVELS) await tx`insert into cmp_level (sport_id, level_no, name) values (${sp.id}, ${n}, ${name}) on conflict do nothing`;
    const types: [string, string, string, string][] = [['KNOCKOUT', 'Knockout', 'KNOCKOUT', 'Losers are eliminated each round until one champion is left.'],
      ['POINTS', 'Points Table', 'POINTS', 'Everyone meets everyone in their group (round robin); the points table decides the positions.'],
      ['COMBINED', 'Group Stage + Knockout', 'COMBINED', 'Level 1 group matches on points, then Top 16, Quarter Finals, Semi Finals and Final as knockout.']];
    for (const [code, name, format, d] of types) {
      const [t] = await tx`insert into cmp_tournament_type (enterprise_id, code, name, format, description, seeded_flag, created_by) values (${enterpriseId}, ${code}, ${name}, ${format}, ${d}, 'Y', 'SYSTEM')
        on conflict (enterprise_id, code) do update set code = excluded.code returning id`;
      const stages: [number, string, string, number | null, number | null][] = format === 'COMBINED'
        ? [[1, 'Level 1 – Group Stage', 'POINTS', 4, 16], [2, 'Level 2 – Top 16', 'KNOCKOUT', null, 8], [3, 'Level 3 – Quarter Finals', 'KNOCKOUT', null, 4], [4, 'Level 4 – Semi Finals', 'KNOCKOUT', null, 2], [5, 'Level 5 – Final', 'KNOCKOUT', null, 1]]
        : [[1, format === 'KNOCKOUT' ? 'Knockout' : 'Points Table', format, format === 'POINTS' ? 1 : null, format === 'KNOCKOUT' ? 1 : null]];
      for (const [no, name2, f, g, a] of stages) await tx`insert into cmp_tournament_stage (type_id, stage_no, name, format, groups_count, advance_count) values (${t.id}, ${no}, ${name2}, ${f}, ${g}, ${a}) on conflict do nothing`;
    }
  });
}

export async function sportsOf(enterpriseId: string, all = false) {
  await ensureSeeds(enterpriseId);
  return sql`select * from cmp_sport where enterprise_id = ${enterpriseId} ${all ? sql`` : sql`and active_flag = 'Y'`} order by seeded_flag desc, name`;
}
