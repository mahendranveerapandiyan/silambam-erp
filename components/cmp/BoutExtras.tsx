import { fmtDateTime } from '@/lib/util';
import { sideInfo, type MatchRules } from '@/lib/matchRules';
import { Back, Badge } from '../ui';
import { ConfirmButton } from '../client';
import { applySuperSub, undoSuperSub, requestReview, decideReview } from '@/app/(app)/competitions/matchActions';

type Info = NonNullable<Awaited<ReturnType<typeof sideInfo>>>;
const OUT: Record<string, [string, string]> = { PENDING: ['amber', 'Waiting for the referee'], UPHELD: ['green', 'Upheld'], REJECTED: ['red', 'Rejected'] };

/** Below the bout sheet: Super Sub card and Review for each side. */
export function BoutExtras({ compId, boutId, rules, sides, colors, canAct, reviewAllowed, done, rounds }:
  { compId: string; boutId: string; rules: MatchRules; sides: { key: 'RED' | 'BLUE'; info: Info | null }[]; colors: { name: string; hex: string }[]; canAct: boolean; reviewAllowed: boolean; done: boolean; rounds: string[] }) {
  if (!rules.super_sub.enabled && !(rules.review.enabled && reviewAllowed)) return null;
  const back = `/competitions/${compId}/bout/${boutId}`;
  return (
    <div className="mt-4 grid gap-4 md:grid-cols-2" data-bout-extras>
      {sides.map(({ key, info }, i) => (
        <div key={key} className="card" style={{ borderTop: `4px solid ${colors[i]?.hex ?? '#999'}` }} data-extras-side={key}>
          <h3 className="mb-2 font-semibold">{colors[i]?.name ?? key} – {info?.teamName ?? 'no team'}</h3>
          {!info ? <p className="muted">No player.</p> : <>
            {rules.super_sub.enabled && <div className="mb-4" data-super-sub>
              <div className="label">Super Sub card {info.team ? <span className="normal-case">({info.left} of {rules.super_sub.per_category} left in this category)</span> : null}</div>
              {info.sub ? <div className="flex flex-wrap items-center gap-2 rounded bg-blue-50 p-2 text-sm"><span>🔄 <b>{info.sub.in_name}</b> plays for <b>{info.sub.out_name}</b>{info.sub.reason ? ` – ${info.sub.reason}` : ''}</span>
                {canAct && <form action={undoSuperSub.bind(null, compId, boutId, key)} className="ml-auto"><Back to={back} /><ConfirmButton className="btn btn-sm" message="Take the Super Sub card back?">Undo</ConfirmButton></form>}</div>
                : !info.team ? <p className="muted text-sm">For team players only.</p>
                : done ? <p className="muted text-sm">Not used.</p>
                : info.left <= 0 ? <p className="text-sm text-amber-700">All Super Sub cards of {info.teamName} in this category are used.</p>
                : canAct && <form action={applySuperSub.bind(null, compId, boutId, key)} className="grid gap-2 sm:grid-cols-2">
                  <Back to={back} />
                  {info.outs.length > 1 ? <select name="out" required className="input" defaultValue=""><option value="" disabled>Going out…</option>{info.outs.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select>
                    : <input type="hidden" name="out" value={info.outs[0]?.key ?? ''} />}
                  <select name="in" required className="input" defaultValue=""><option value="" disabled>Coming in…</option>{info.ins.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select>
                  <input name="reason" className="input sm:col-span-2" placeholder="Reason (optional), e.g. injury" />
                  {info.ins.length ? <div className="sm:col-span-2"><ConfirmButton className="btn btn-sm" message={`Use a Super Sub card of ${info.teamName}?`}>Use Super Sub card</ConfirmButton></div> : <p className="muted text-sm sm:col-span-2">The team has no other player to bring in.</p>}
                </form>}
            </div>}
            {rules.review.enabled && reviewAllowed && <div data-review>
              <div className="label">Review <span className="normal-case">({info.reviewsLeft} of {rules.review.per_match} left in this match{rules.review.keep_if_upheld ? ', an upheld review is kept' : ''})</span></div>
              {info.reviews.map((r) => <div key={r.id} className="mb-2 rounded border p-2 text-sm" data-review-row={r.outcome_code}>
                <div className="flex flex-wrap items-center gap-2"><Badge color={OUT[r.outcome_code][0]}>{OUT[r.outcome_code][1]}</Badge>{r.round_label && <span className="text-xs">{r.round_label}</span>}<span>{r.reason}</span>
                  <span className="ml-auto text-xs text-slate-500">{fmtDateTime(r.requested_at)}</span></div>
                {r.decision_note && <div className="mt-1 text-xs">Referee: {r.decision_note}</div>}
                {r.outcome_code === 'PENDING' && canAct && <form action={decideReview.bind(null, compId, boutId, String(r.id))} className="mt-2 flex flex-wrap gap-2"><Back to={back} />
                  <input name="note" className="input flex-1" placeholder="Referee's note" />
                  <button name="outcome" value="UPHELD" className="btn btn-sm bg-green-600 text-white">Upheld</button><button name="outcome" value="REJECTED" className="btn btn-sm">Rejected</button></form>}
              </div>)}
              {canAct && !done && info.reviewsLeft > 0 && !info.reviews.some((r) => r.outcome_code === 'PENDING') && <form action={requestReview.bind(null, compId, boutId, key)} className="flex flex-wrap gap-2">
                <Back to={back} />
                <select name="round_label" className="input w-36"><option value="">Round…</option>{rounds.map((r) => <option key={r} value={r}>{r}</option>)}</select>
                <input name="reason" required className="input flex-1" placeholder="What to review, e.g. point given to blue in round 2" />
                <button className="btn btn-sm">Request review</button></form>}
              {info.reviewsLeft <= 0 && <p className="text-sm text-slate-500">No reviews left in this match.</p>}
            </div>}
          </>}
        </div>))}
    </div>
  );
}
