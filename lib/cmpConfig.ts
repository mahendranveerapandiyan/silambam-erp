/*
 * Competitions – evaluation template model and scoring (shared by the template builder in the browser,
 * the score sheets and the server). No server-only imports here.
 *
 * Processes (seeded, fixed):
 *  SKILL    – individual skills (like an exam: skills instead of subjects, each with sections)
 *  SPARRING – two participants head to head in rounds (red / blue)
 *  OPTION   – the participant chooses skill(s) or sparring; or both in sequence (skill score carried into sparring)
 */

export const PROCESSES: [string, string, string][] = [
  ['SKILL', 'Individual Skills Based', 'Like an exam: each skill (Adimurai, War Silambam, Decoration …) is evaluated on its sections; the highest total wins.'],
  ['SPARRING', 'Sparring Based', 'Two participants fight head to head in timed rounds (like karate); points minus negative marks; ties go to extra rounds, then the tie-break.'],
  ['OPTION', 'Option Based', 'Fixtures are made first; at each bout, in the arena, every player (or team) chooses their competing method – the skill they show (e.g. War Silambam) – which is scored on the bout sheet and added to the fight.'],
  ['SKILL_SPARRING', 'Individual and Sparring Based', 'Combined: every participant first performs their individual skills; when that is over the fixtures are made by slot number and they spar – their individual score opens each bout as the “Individual Score”.'],
];

/** Is the skill score carried into the fights (as the opening Individual Score)? */
export const carriesSkill = (process: string, c: TemplateConfig | null | undefined) => !!c && process === 'SKILL_SPARRING';
// option based: the competing method is chosen by each player in the arena at every bout, and scored on the bout sheet
export const processLabel = (k: string) => PROCESSES.find((p) => p[0] === k)?.[1] ?? k;

export const BYE_SYSTEMS: [string, string, string][] = [
  ['MANUAL', 'Manual bye selection', 'When a round has an odd number of participants, the organiser picks who gets the bye.'],
  ['LFM', 'Last, First and Middle', 'Round by round the bye goes in turn to the last participant, then the first, then the middle one – never twice to the same participant in a category. Neighbours in the list fight each other (1 v 2, 3 v 4 …).'],
  ['TOP_SEED', 'Top seed', 'Byes go to the highest seeded (best ranked) participants who have not had one yet – a reward for past performance.'],
];
export const DRAW_METHODS: [string, string, string][] = [
  ['SLOT', 'Slot number', 'On the competition day each participant gets a slot number; “Rearrange” sorts them in ascending slot order and neighbours fight.'],
  ['RANDOM', 'Random draw', 'The order is drawn at random when the fixtures are made.'],
  ['REGISTRATION', 'Registration order', 'In the order participants were registered.'],
  ['MANUAL', 'Manual order', 'The organiser sets the order by hand (using the slot numbers).'],
];
export const label3 = (list: [string, string, string][], k: string | null | undefined) => list.find((x) => x[0] === k)?.[1] ?? k ?? '—';

export type Section = { key: string; name: string; input: 'RANGE' | 'LOV'; min: number; max: number; weight: number; values: { label: string; value: number }[] };
export type Negative = { enabled: boolean; min: number; max: number; reason_required: boolean };
export type Skill = { key: string; name: string; time_sec: number; max_marks: number; sections: Section[]; negative: Negative };
export type Round = { key: string; name: string; time_sec: number; extra: boolean };
export type Sparring = {
  extra_time_sec: number;
  colors: { name: string; hex: string }[]; rounds: Round[]; rest_sec: number; max_points_per_round: number;
  negative: Negative; warnings: { enabled: boolean; max: number }; allow_sub: boolean; tie_breaks: string[];
};
export type Combine = { mode: 'CHOOSE' | 'SEQUENCE'; first: 'SKILL' | 'SPARRING'; carry: 'ADD' | 'FACTOR' | 'NONE'; factor: number; multiple_skills: boolean };
export type TemplateConfig = { skills: Skill[]; skill_total: 'SUM' | 'AVERAGE'; sparring: Sparring; combine: Combine };

let n = 0;
export const key = (p = 'k') => `${p}${Date.now().toString(36)}${(n++).toString(36)}`;

const sec = (name: string, max = 10, weight = 50): Section => ({ key: key('s'), name, input: 'RANGE', min: 0, max, weight, values: [] });
const skill = (name: string): Skill => ({ key: key('sk'), name, time_sec: 120, max_marks: 10, sections: [sec('Technique'), sec('Presentation')], negative: { enabled: true, min: 0, max: 2, reason_required: true } });

export function defaultConfig(process: string): TemplateConfig {
  return {
    skills: process === 'SPARRING' ? [] : [skill('Adimurai'), skill('War Silambam'), skill('Decoration')],
    skill_total: 'SUM',
    sparring: {
      colors: [{ name: 'Red', hex: '#dc2626' }, { name: 'Blue', hex: '#2563eb' }],
      rounds: process === 'SKILL' ? [] : [
        { key: 'r1', name: 'Round 1', time_sec: 120, extra: false }, { key: 'r2', name: 'Round 2', time_sec: 120, extra: false },
        { key: 'x1', name: 'Extra Round 1', time_sec: 60, extra: true }, { key: 'x2', name: 'Extra Round 2', time_sec: 60, extra: true },
      ],
      rest_sec: 30, max_points_per_round: 0, extra_time_sec: 30,
      negative: { enabled: true, min: 0, max: 5, reason_required: true }, warnings: { enabled: true, max: 3 }, allow_sub: false, tie_breaks: ['TOSS'],
    },
    combine: { mode: 'SEQUENCE', first: 'SKILL', carry: 'ADD', factor: 1, multiple_skills: process === 'SKILL_SPARRING' },
  };
}

const num = (v: unknown, d: number, lo = -1e6, hi = 1e6) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const str = (v: unknown, d = '') => (typeof v === 'string' ? v.slice(0, 120) : d);
const neg = (v: any): Negative => ({ enabled: !!v?.enabled, min: num(v?.min, 0, 0), max: num(v?.max, 0, 0), reason_required: !!v?.reason_required });

/** Clean a config from the browser. */
export function sanitizeConfig(raw: any, process: string): TemplateConfig {
  const d = defaultConfig(process);
  const skills: Skill[] = (Array.isArray(raw?.skills) ? raw.skills : []).slice(0, 30).map((s: any) => ({
    key: str(s?.key) || key('sk'), name: str(s?.name) || 'Skill', time_sec: num(s?.time_sec, 0, 0, 36000), max_marks: num(s?.max_marks, 10, 0.01, 10000),
    sections: (Array.isArray(s?.sections) ? s.sections : []).slice(0, 30).map((x: any) => ({
      key: str(x?.key) || key('s'), name: str(x?.name) || 'Section', input: x?.input === 'LOV' ? 'LOV' : 'RANGE', min: num(x?.min, 0), max: num(x?.max, 10), weight: num(x?.weight, 0, 0, 1000),
      values: (Array.isArray(x?.values) ? x.values : []).slice(0, 20).map((v: any) => ({ label: str(v?.label) || String(v?.value ?? ''), value: num(v?.value, 0) })),
    })),
    negative: neg(s?.negative),
  }));
  const sp = raw?.sparring ?? {};
  const colors = (Array.isArray(sp.colors) ? sp.colors : d.sparring.colors).slice(0, 2).map((c: any, i: number) => ({ name: str(c?.name) || (i ? 'Blue' : 'Red'), hex: /^#[0-9a-f]{6}$/i.test(c?.hex) ? c.hex : i ? '#2563eb' : '#dc2626' }));
  while (colors.length < 2) colors.push(d.sparring.colors[colors.length]);
  const sparring: Sparring = {
    colors,
    rounds: (Array.isArray(sp.rounds) ? sp.rounds : []).slice(0, 12).map((r: any, i: number) => ({ key: str(r?.key) || `r${i + 1}`, name: str(r?.name) || `Round ${i + 1}`, time_sec: num(r?.time_sec, 120, 0, 36000), extra: !!r?.extra })),
    rest_sec: num(sp.rest_sec, 0, 0, 3600), max_points_per_round: num(sp.max_points_per_round, 0, 0, 1000), extra_time_sec: num(sp.extra_time_sec, 30, 0, 3600),
    negative: neg(sp.negative), warnings: { enabled: !!sp.warnings?.enabled, max: num(sp.warnings?.max, 0, 0, 50) }, allow_sub: !!sp.allow_sub,
    tie_breaks: (Array.isArray(sp.tie_breaks) ? sp.tie_breaks : ['TOSS']).map((x: unknown) => str(x)).filter(Boolean).slice(0, 5),
  };
  const c = raw?.combine ?? {};
  const combine: Combine = { mode: c.mode === 'CHOOSE' ? 'CHOOSE' : 'SEQUENCE', first: c.first === 'SPARRING' ? 'SPARRING' : 'SKILL', carry: ['ADD', 'FACTOR', 'NONE'].includes(c.carry) ? c.carry : 'ADD', factor: num(c.factor, 1, 0, 100), multiple_skills: !!c.multiple_skills };
  return { skills: process === 'SPARRING' ? [] : skills, skill_total: raw?.skill_total === 'AVERAGE' ? 'AVERAGE' : 'SUM', sparring: process === 'SKILL' ? { ...sparring, rounds: [] } : sparring, combine };
}

/** Problems that stop a template being used. */
export function configProblems(c: TemplateConfig, process: string) {
  const p: string[] = [];
  if (process !== 'SPARRING') {
    if (!c.skills.length) p.push('Add at least one skill');
    for (const s of c.skills) {
      if (!s.sections.length) p.push(`${s.name}: add at least one section`);
      for (const x of s.sections) {
        if (x.input === 'RANGE' && !(x.max > x.min)) p.push(`${s.name} › ${x.name}: the maximum must be above the minimum`);
        if (x.input === 'LOV' && x.values.length < 2) p.push(`${s.name} › ${x.name}: a list of values needs at least two values`);
        // scores are on the skill's scale: (score × weight %) summed gives the mark out of the skill's marks
        if (x.input === 'RANGE' && x.max > s.max_marks) p.push(`${s.name} › ${x.name}: the maximum score (${x.max}) cannot be above the skill's marks (${s.max_marks}) – scores are given out of ${s.max_marks}`);
        if (x.input === 'LOV' && x.values.some((v) => v.value > s.max_marks)) p.push(`${s.name} › ${x.name}: a value is above the skill's marks (${s.max_marks})`);
      }
      if (s.sections.reduce((t, x) => t + x.weight, 0) <= 0) p.push(`${s.name}: give the sections a weight`);
      if (s.negative.enabled && s.negative.max < s.negative.min) p.push(`${s.name}: maximum negative marks below the minimum`);
    }
  }
  if (process !== 'SKILL') {
    if (!c.sparring.rounds.some((r) => !r.extra)) p.push('Add at least one regular (non-extra) sparring round');
    if (!c.sparring.tie_breaks.length) p.push('Choose how a tie is decided');
  }
  return p;
}

/* ---------------------------------------------------------------- scoring */

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * A skill's mark: the weighted sum of the section scores – each score (entered on the skill's scale, e.g. out of 10)
 * × its weight % – e.g. (0×10%) + (5×30%) + (5×30%) + (5×30%) = 4.5 out of 10; kept within 0 … max marks, minus negative marks.
 */
export function skillMark(s: Skill, scores: Record<string, number | null | undefined>, negative: number | null | undefined) {
  const tw = s.sections.reduce((t, x) => t + x.weight, 0);
  if (!tw) return null;
  let sum = 0;
  for (const x of s.sections) {
    const v = scores[x.key];
    if (v === null || v === undefined || Number.isNaN(v)) return null;
    sum += v * x.weight;
  }
  const mark = Math.max(0, Math.min(s.max_marks, sum / tw));
  return r2(mark - (s.negative.enabled ? Number(negative ?? 0) : 0));
}

/** A section's share of the mark for a score (score × weight %). */
export const sectionMark = (s: Skill, x: Section, v: number | null | undefined) => {
  const tw = s.sections.reduce((t, y) => t + y.weight, 0);
  return v === null || v === undefined || Number.isNaN(v) || !tw ? null : r2((v * x.weight) / tw);
};

/** A participant's skill score from the marks of the skills they showed: their sum (usual) or their average. */
export function skillTotal(c: Pick<TemplateConfig, 'skill_total'>, marks: number[]) {
  if (!marks.length) return null;
  const sum = marks.reduce((t, m) => t + m, 0);
  return r2(c.skill_total === 'AVERAGE' ? sum / marks.length : sum);
}

/** What a skill score is worth when carried into the sparring. */
export function carried(c: Combine, skillTotal: number | null | undefined) {
  if (skillTotal === null || skillTotal === undefined || c.carry === 'NONE') return 0;
  return r2(c.carry === 'FACTOR' ? skillTotal * c.factor : skillTotal);
}

export type SideScore = { round_key: string; sub_flag: string; points: number | null; negative: number | null; warnings: number | null };
/** A side's sparring total: carried skill score + points – negative marks over the rounds. */
export function sideTotal(rows: SideScore[], carry = 0) {
  return r2(carry + rows.reduce((t, r) => t + Number(r.points ?? 0) - Number(r.negative ?? 0), 0));
}

export const fmtTime = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
export const parseTime = (v: string) => { const m = /^(\d+):(\d{1,2})$/.exec(v.trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : Number(v) * 60 || 0; };

/** Score display of a category: EXACT = 2 decimals (18.20), ROUND = nearest whole number (18.5 → 19), UP = next whole number (18.2 → 19). */
export type ScoreDisplay = 'EXACT' | 'ROUND' | 'UP';
export const SCORE_DISPLAYS: [ScoreDisplay, string][] = [['EXACT', 'Exact (2 decimals)'], ['ROUND', 'Rounded'], ['UP', 'Rounded up']];
export function fmtScore(v: number | string | null | undefined, mode: string | null | undefined = 'EXACT') {
  if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) return '';
  const n = Number(v);
  if (mode === 'ROUND') return String(Math.round(n + 1e-9));
  if (mode === 'UP') return String(Math.ceil(n - 1e-9));
  return n.toFixed(2);
}
