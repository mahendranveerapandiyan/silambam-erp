import 'server-only';
import { sql, type Row } from './db';
import { ruleFails, type Rule, type Facts } from './tournament';
import { ageOn } from './util';

/*
 * Guest participants: students of other schools. Category rules are checked on what a guest has –
 * age (from the date of birth on the competition date), gender, weight, height; they count as "Open"
 * for the Competition Category rule. Rules about our own classes / grades / branches are skipped.
 */
export const GUEST_RULE_FIELDS = ['AGE', 'GENDER', 'WEIGHT', 'HEIGHT', 'COMPETITION_CATEGORY'];

export function guestFacts(g: Row, date: string): Facts {
  return {
    AGE: g.date_of_birth ? ageOn(g.date_of_birth, date) : null, GENDER: g.gender_code ?? null,
    WEIGHT: g.weight_kg === null || g.weight_kg === undefined ? null : Number(g.weight_kg), HEIGHT: g.height_cm === null || g.height_cm === undefined ? null : Number(g.height_cm),
    COMPETITION_CATEGORY: 'OPEN',
  };
}
export function guestEligible(rules: Rule[], g: Row, date: string, describe: (r: Rule) => string) {
  const facts = guestFacts(g, date);
  const why = rules.filter((r) => GUEST_RULE_FIELDS.includes(r.field_code)).map((r) => ruleFails(r, facts, describe)).filter(Boolean) as string[];
  return { ok: !why.length, why };
}

export async function guestsOf(enterpriseId: string, opts: { q?: string | null; school?: string | null; active?: boolean } = {}) {
  const like = opts.q ? `%${opts.q.trim()}%` : null;
  return sql`select g.id, g.guest_number, g.full_name, g.date_of_birth, g.gender_code, g.weight_kg, g.height_cm, g.standard, g.phone, g.id_type_code, g.id_number, g.active_flag,
      g.school_id, s.name school_name, g.photo_data is not null has_photo, extract(epoch from g.last_update_date)::bigint v,
      (select meaning from lookup_value where lookup_type = 'GENDER' and lookup_code = g.gender_code) gender,
      (select meaning from lookup_value where lookup_type = 'IDENTIFICATION_TYPE' and lookup_code = g.id_type_code) id_type,
      (select count(*) from cmp_entry e where e.guest_id = g.id and e.status_code <> 'WITHDRAWN')::int entries
    from cmp_guest g left join cmp_school s on s.id = g.school_id
    where g.enterprise_id = ${enterpriseId} ${opts.active ? sql`and g.active_flag = 'Y'` : sql``} ${opts.school ? sql`and g.school_id = ${opts.school}` : sql``}
      ${like ? sql`and (g.full_name ilike ${like} or g.guest_number ilike ${like} or g.id_number ilike ${like} or g.phone ilike ${like} or s.name ilike ${like})` : sql``}
    order by s.name nulls last, g.full_name`;
}

export async function nextGuestNumber(tx: typeof sql, enterpriseId: string) {
  const [r] = await tx`select coalesce(max(nullif(regexp_replace(guest_number, '\\D', '', 'g'), '')::int), 0) + 1 n from cmp_guest where enterprise_id = ${enterpriseId}`;
  return `GST-${String(r.n).padStart(4, '0')}`;
}
