'use server';
import { sql } from '@/lib/db';
import { requirePriv, can } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { categoryDay, canScore } from '@/lib/cmpDay';
import { matchRules, sideInfo, REVIEW_PROCESSES } from '@/lib/matchRules';

const SIDES = ['RED', 'BLUE'] as const;
type Side = (typeof SIDES)[number];

/** The bout, its category day and rules – only for those who may score it. */
async function bout(compId: string, boutId: string) {
  const u = await requirePriv(['CD_COMPETITION_PRV', 'CD_COMPETITION_SCORE_PRV']);
  const [b] = await sql`select b.*, c.match_rules, c.id competition_id from cmp_bout b join cmp_comp_category cc on cc.id = b.comp_category_id join cmp_competition c on c.id = cc.competition_id
    where b.id = ${boutId} and c.id = ${compId} and c.enterprise_id = ${u.enterpriseId}`;
  if (!b) throw new Error('Bout not found');
  const d = await categoryDay(String(b.comp_category_id), u.enterpriseId);
  if (!d || !(await canScore(u, d))) throw new Error('Only the scorers of this arena can do this');
  return { u, b, d, rules: matchRules(b.match_rules) };
}
const sideOf = (s: string): Side => { if (!SIDES.includes(s as Side)) throw new Error('Choose red or blue'); return s as Side; };
const ref = (key: string | null) => {
  const m = String(key ?? '').match(/^([pg])(\d+)$/);
  if (!m) return null;
  return m[1] === 'p' ? { person: m[2], guest: null } : { person: null, guest: m[2] };
};

/** Super Sub card: another player of the team plays this bout. */
export async function applySuperSub(compId: string, boutId: string, sideKey: string, fd: FormData) {
  await act(backOf(fd, `/competitions/${compId}/bout/${boutId}`), async () => {
    const { u, b, rules } = await bout(compId, boutId);
    const side = sideOf(sideKey);
    if (!rules.super_sub.enabled) throw new Error('Super Sub cards are switched off for this competition');
    if (b.status_code === 'DONE') throw new Error('The bout is over – the winner is announced');
    const info = await sideInfo(b, side, rules);
    if (!info?.team) throw new Error('This player is not in a team – the Super Sub card is for team players');
    if (info.sub) throw new Error('A Super Sub card is already used on this side of the bout');
    if (info.left <= 0) throw new Error(`${info.teamName} has used its ${rules.super_sub.per_category} Super Sub card(s) in this category`);
    const o = formObj(fd);
    const outKey = o.out ?? info.outs[0]?.key ?? null;
    const out = ref(outKey), inn = ref(o.in);
    if (!out || !info.outs.some((x) => x.key === outKey)) throw new Error('Choose the player going out');
    if (!inn || !info.ins.some((x) => x.key === o.in)) throw new Error('Choose the player coming in (a player of the same team)');
    await sql`insert into cmp_super_sub ${sql({ competition_id: compId, comp_category_id: b.comp_category_id, bout_id: boutId, team_id: info.team, side,
      out_person_id: out.person, out_guest_id: out.guest, in_person_id: inn.person, in_guest_id: inn.guest, reason: o.reason, created_by: u.username })}`;
    return { msg: `Super Sub card used for ${info.teamName}: ${info.ins.find((x) => x.key === o.in)?.name} comes in. ${info.left - 1} card(s) left in this category.` };
  });
}

export async function undoSuperSub(compId: string, boutId: string, sideKey: string, fd: FormData) {
  await act(backOf(fd, `/competitions/${compId}/bout/${boutId}`), async () => {
    const { b, u } = await bout(compId, boutId);
    if (b.status_code === 'DONE' && !can(u, 'CD_COMPETITION_PRV', 'WRITE')) throw new Error('The bout is over – only an organiser can undo the card');
    await sql`delete from cmp_super_sub where bout_id = ${boutId} and side = ${sideOf(sideKey)}`;
    return { msg: 'Super Sub card taken back – the card is available again.' };
  });
}

/** Review: the team asks the referee to look again at a decision (stick fight bouts). */
export async function requestReview(compId: string, boutId: string, sideKey: string, fd: FormData) {
  await act(backOf(fd, `/competitions/${compId}/bout/${boutId}`), async () => {
    const { u, b, d, rules } = await bout(compId, boutId);
    const side = sideOf(sideKey);
    if (!rules.review.enabled) throw new Error('Reviews are switched off for this competition');
    if (!rules.review.processes.includes(d.process)) throw new Error(`Reviews are only for ${rules.review.processes.map((p) => REVIEW_PROCESSES.find(([k]) => k === p)?.[1] ?? p).join(', ')} bouts`);
    const info = await sideInfo(b, side, rules);
    if (!info) throw new Error('No player on this side');
    if (info.reviews.some((r) => r.outcome_code === 'PENDING')) throw new Error('A review of this side is waiting for the referee');
    if (info.reviewsLeft <= 0) throw new Error(`${info.teamName ?? 'This side'} has used its review(s) for this match`);
    const o = formObj(fd);
    if (!o.reason) throw new Error('Enter what is to be reviewed');
    await sql`insert into cmp_bout_review ${sql({ bout_id: boutId, team_id: info.team, side, round_label: o.round_label, reason: o.reason, requested_by: u.username })}`;
    return { msg: 'Review requested – the referee decides it below.' };
  });
}

export async function decideReview(compId: string, boutId: string, reviewId: string, fd: FormData) {
  await act(backOf(fd, `/competitions/${compId}/bout/${boutId}`), async () => {
    const { u } = await bout(compId, boutId);
    const o = formObj(fd);
    if (o.outcome !== 'UPHELD' && o.outcome !== 'REJECTED') throw new Error('Choose the decision');
    const [r] = await sql`update cmp_bout_review set outcome_code = ${o.outcome}, decision_note = ${o.note}, decided_by = ${u.username}, decided_at = now()
      where id = ${reviewId} and bout_id = ${boutId} and outcome_code = 'PENDING' returning id`;
    if (!r) throw new Error('This review is already decided');
    return { msg: o.outcome === 'UPHELD' ? 'Review upheld – correct the scores on the sheet if the decision changes them.' : 'Review rejected – the decision stands.' };
  });
}

/** Points Table › Super Sub & Review settings. */
export async function saveMatchRules(compId: string, fd: FormData) {
  const u = await requirePriv('CD_COMPETITION_PRV', 'WRITE');
  await act(backOf(fd, `/competitions/${compId}?tab=points`), async () => {
    const o = formObj(fd);
    const r = matchRules({ super_sub: { enabled: o.ss_enabled === 'Y', per_category: o.ss_per }, review: { enabled: o.rv_enabled === 'Y', per_match: o.rv_per, keep_if_upheld: o.rv_keep === 'Y', processes: fd.getAll('rv_proc').map(String) } });
    const [c] = await sql`update cmp_competition set match_rules = ${r as any}, last_updated_by = ${u.username}, last_update_date = now() where id = ${compId} and enterprise_id = ${u.enterpriseId} returning id`;
    if (!c) throw new Error('Competition not found');
    return { msg: 'Super Sub and Review rules saved.' };
  });
}
