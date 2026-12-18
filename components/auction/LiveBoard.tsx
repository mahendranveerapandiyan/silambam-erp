'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveState } from '@/lib/auction';

type Profile = NonNullable<NonNullable<LiveState['player']>['profile']>;
const place = (n: number | null) => (n === 1 ? '🥇 1st' : n === 2 ? '🥈 2nd' : n === 3 ? '🥉 3rd' : n ? `${n}th` : '—');
/** Past competitions, strongest area and the last grade exam of the player who is up. */
export function PlayerCard({ pr }: { pr: Profile }) {
  return (
    <div className="mt-4 grid gap-3 text-sm sm:grid-cols-3" data-player-profile>
      <div className="rounded-lg border p-3"><div className="mb-1 text-xs font-semibold uppercase text-slate-500">Strongest area</div>
        <div className="font-semibold">{pr.strongest.summary}</div>
        <div className="mt-1 text-xs text-slate-500">{pr.record.competitions} competition(s) · {pr.record.podiums} podium(s){pr.strongest.sparring ? ` · bouts ${pr.strongest.sparring}` : ''}</div></div>
      <div className="rounded-lg border p-3"><div className="mb-1 text-xs font-semibold uppercase text-slate-500">Last competitions</div>
        {pr.competitions.length ? <ul className="space-y-1">{pr.competitions.slice(0, 3).map((c, i) => <li key={i}><b>{place(c.place)}</b> · {c.name} – {c.category}<div className="text-xs text-slate-500">{c.date}{c.won + c.lost ? ` · won ${c.won}, lost ${c.lost}` : ''}{c.skill !== null ? ` · skill ${c.skill}` : ''}</div></li>)}</ul> : <div className="text-slate-500">No competitions yet</div>}</div>
      <div className="rounded-lg border p-3"><div className="mb-1 text-xs font-semibold uppercase text-slate-500">Last grade exam</div>
        {pr.exam ? <><div className="font-semibold">{pr.exam.name}</div><div>Appeared for <b>{pr.exam.grade ?? '—'}</b></div>
          <div><span className={pr.exam.result === 'PASS' ? 'text-green-700' : 'text-red-700'}>{pr.exam.result === 'PASS' ? 'Passed' : 'Failed'}</span>{pr.exam.percentage !== null ? ` · ${pr.exam.percentage}%` : ''}{pr.exam.rating ? ` · ${pr.exam.rating}` : ''}</div>
          <div className="text-xs text-slate-500">{pr.exam.date ?? ''}{pr.exam.best ? ` · best: ${pr.exam.best}` : ''}</div></> : <div className="text-slate-500">No grade exam result</div>}</div>
    </div>
  );
}

/** The live auction board: the player up, the highest bid, bid buttons (owners for their team, the auctioneer for any) and the teams' credit. */
export function LiveBoard({ auctionId, initial, needsAck }: { auctionId: string; initial: LiveState; needsAck: boolean }) {
  const [st, setSt] = useState<LiveState>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState(needsAck);
  const [amount, setAmount] = useState<Record<string, string>>({});
  const [pick, setPick] = useState('');
  const seq = useRef(initial.seq);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/auction/${auctionId}/state`, { cache: 'no-store' });
      if (!r.ok) return;
      const j = (await r.json()) as LiveState;
      if (j.seq !== seq.current || j.status !== st.status) { seq.current = j.seq; setSt(j); }
    } catch { /* offline for a moment – the next poll tries again */ }
  }, [auctionId, st.status]);

  useEffect(() => { const t = setInterval(load, 1500); return () => clearInterval(t); }, [load]);

  const step = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/auction/${auctionId}/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      setMsg({ ok: !!j.ok, text: j.message });
      if (body.kind === 'ACK' && j.ok) setAck(false);
      seq.current = -1; await load();
    } finally { setBusy(false); }
  };

  const p = st.player;
  const mine = st.teams.filter((t) => st.myTeams.includes(t.id));
  const canBid = st.status === 'LIVE' && !!p;
  const bidFor = (teamId: string) => {
    const v = amount[teamId];
    return step({ kind: 'BID', teamId, amount: v ? Number(v) : undefined });
  };
  const statusText: Record<string, string> = { DRAFT: 'Not started', LIVE: 'LIVE', PAUSED: 'Paused', CLOSED: 'Closed' };

  return (
    <div className="mx-auto max-w-7xl p-3 sm:p-6" data-live-board data-status={st.status}>
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <div><h1 className="text-xl font-bold sm:text-2xl">{st.name}</h1><div className="text-sm text-slate-500">{st.competition} · round {st.round}</div></div>
        <span className={`rounded-full px-3 py-1 text-sm font-semibold ${st.status === 'LIVE' ? 'animate-pulse bg-green-600 text-white' : 'bg-slate-200 text-slate-700'}`} data-live-status>{statusText[st.status] ?? st.status}</span>
        <div className="ml-auto flex gap-3 text-sm"><span>Pool <b>{st.counts.pool}</b></span><span>Sold <b>{st.counts.sold}</b></span><span>Retained <b>{st.counts.retained}</b></span><span>Unsold <b>{st.counts.unsold}</b></span></div>
        {(st.auctioneer || st.myTeams.length > 0) && <a className="btn btn-sm" href={`/auction-live/${auctionId}/squad`} data-squad-link>{st.auctioneer ? 'Squads & categories' : 'My squad & categories'}</a>}
        <a className="btn btn-sm" href={st.auctioneer ? `/auctions/${auctionId}` : '/auctions'}>Back</a>
      </header>

      {ack && <div className="card mb-4 border-amber-300 bg-amber-50" data-ack>
        <p className="mb-2 text-sm">Owner acknowledgement: I have read, understood and agree to abide by the rules of this series, and that the decisions of the Committee Head and Organizing Committee are final. I will make sure my team follows the rules and plays fair.</p>
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => step({ kind: 'ACK' })}>I accept the rules</button></div>}

      {msg && <div className={`mb-4 rounded-lg px-4 py-3 text-sm font-medium ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`} data-live-msg>{msg.text}<button className="float-right text-xs underline" onClick={() => setMsg(null)}>close</button></div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="card lg:col-span-2" data-player-card>
          {p ? <div className="flex flex-col gap-5 sm:flex-row">
            {p.photo ? <img src={p.photo} alt="" className="h-40 w-40 shrink-0 rounded-xl object-cover" /> : <div className="flex h-40 w-40 shrink-0 items-center justify-center rounded-xl bg-slate-200 text-4xl font-bold text-slate-600">{String(p.name).split(/\s+/).map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()}</div>}
            <div className="flex-1">
              <div className="text-sm uppercase tracking-wide text-slate-500">Can play: {p.category}{p.round > 1 ? ` · round ${p.round}` : ''}</div>
              <h2 className="text-3xl font-bold" data-player-name>{p.name}</h2>
              <div className="mb-3 text-sm text-slate-600">{p.number}{p.school ? ` · ${p.school}` : ''} · base credit <b>{p.base}</b> {p.state && <span className="ml-1 rounded bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800">{p.level}</span>}</div>
              <div className="rounded-xl bg-slate-900 p-4 text-white" data-top-bid>
                {st.top ? <><div className="text-sm opacity-70">Highest bid</div><div className="text-4xl font-extrabold" style={{ color: '#fff' }}>{st.top.amount}</div><div className="text-lg" style={{ color: '#fff' }}>{st.top.team}</div></>
                  : <><div className="text-sm opacity-70">No bids yet</div><div className="text-2xl font-bold" style={{ color: '#fff' }}>Opening bid {p.base}</div></>}
              </div>
              <div className="mt-2 text-sm text-slate-500">Next bid at least <b>{st.nextMin}</b> · steps of {st.increment}</div>
              {p.profile && <PlayerCard pr={p.profile} />}
            </div>
          </div> : <div className="py-10 text-center text-slate-500">{st.status === 'LIVE' ? 'Waiting for the auctioneer to bring the next player…' : st.status === 'CLOSED' ? 'The auction is closed.' : 'The auction has not started.'}</div>}

          {/* owners: bid for their own team */}
          {!st.auctioneer && mine.length > 0 && st.bidByOwners && <div className="mt-5 space-y-2" data-owner-bid>
            {mine.map((t) => <div key={t.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
              <b className="mr-2">{t.name}</b><span className="text-sm">credit left <b>{t.available}</b></span>
              <button className="btn btn-primary ml-auto" disabled={!canBid || busy || st.top?.teamId === t.id} onClick={() => step({ kind: 'BID', teamId: t.id })} data-bid-min>Bid {st.nextMin ?? ''}</button>
              <input type="number" className="input w-28" placeholder="amount" step={st.increment} value={amount[t.id] ?? ''} onChange={(e) => setAmount({ ...amount, [t.id]: e.target.value })} />
              <button className="btn" disabled={!canBid || busy || !amount[t.id]} onClick={() => bidFor(t.id)}>Bid amount</button>
              {st.top?.teamId === t.id && <span className="text-sm font-semibold text-green-700">You have the highest bid</span>}
            </div>)}
          </div>}

          {/* auctioneer: controls and bids for any team (paddles in the room) */}
          {st.auctioneer && <div className="mt-5 space-y-3" data-auctioneer>
            <div className="flex flex-wrap gap-2">
              {st.status !== 'LIVE' && st.status !== 'CLOSED' && <button className="btn btn-primary" disabled={busy} onClick={() => step({ kind: 'START' })}>Start auction</button>}
              {st.status === 'LIVE' && <button className="btn" disabled={busy} onClick={() => step({ kind: 'PAUSE' })}>Pause</button>}
              <button className="btn btn-primary" disabled={busy || st.status !== 'LIVE'} onClick={() => step({ kind: 'NEXT' })} data-next>Next player</button>
              <select className="input w-60" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Pick a player…</option>{st.pool.map((x) => <option key={x.id} value={x.id}>{x.name} – {x.category} ({x.base})</option>)}</select>
              <button className="btn" disabled={busy || !pick || st.status !== 'LIVE'} onClick={() => { step({ kind: 'NEXT', playerId: pick }); setPick(''); }}>Bring up</button>
              <span className="mx-2 border-l" />
              <button className="btn bg-green-600 text-white" disabled={busy || !p || !st.top} onClick={() => step({ kind: 'SELL' })} data-sell>Sold</button>
              <button className="btn" disabled={busy || !p || !!st.top} onClick={() => step({ kind: 'UNSOLD' })} data-unsold>Unsold</button>
              <button className="btn" disabled={busy || !st.top} onClick={() => step({ kind: 'UNDO' })}>Undo last bid</button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">{st.teams.map((t) => <div key={t.id} className={`flex items-center gap-2 rounded-lg border p-2 ${st.top?.teamId === t.id ? 'border-green-500 bg-green-50' : ''}`} data-paddle={t.name}>
              {t.logo && <img src={t.logo} alt="" className="h-8 w-8 rounded object-contain" />}<div className="min-w-0 flex-1"><div className="truncate font-medium">{t.name}</div><div className="text-xs text-slate-500">left {t.available}</div></div>
              <input type="number" className="input w-24" placeholder={String(st.nextMin ?? '')} step={st.increment} value={amount[t.id] ?? ''} onChange={(e) => setAmount({ ...amount, [t.id]: e.target.value })} />
              <button className="btn btn-sm btn-primary" disabled={!canBid || busy || st.top?.teamId === t.id} onClick={() => { bidFor(t.id); setAmount({ ...amount, [t.id]: '' }); }}>Bid</button></div>)}</div>
          </div>}
        </section>

        <aside className="space-y-4">
          <div className="card" data-teams-board><h3 className="mb-2 font-semibold">Teams</h3>
            <table className="tbl text-sm"><thead><tr><th>Team</th><th>Left</th><th>Squad</th><th>FP</th></tr></thead>
              <tbody>{st.teams.map((t) => <tr key={t.id} className={st.myTeams.includes(t.id) ? 'bg-blue-50' : ''}><td><div className="flex items-center gap-1">{t.logo && <img src={t.logo} alt="" className="h-5 w-5 rounded object-contain" />}{t.name}</div>
                {t.missing.length > 0 && <div className="text-xs text-amber-700">needs: {t.missing.join(', ')}</div>}</td>
                <td className={t.available < 0 ? 'font-semibold text-red-700' : ''}>{t.available}<div className="text-xs text-slate-400">of {t.total}</div></td><td>{t.squad}</td><td className={t.marks < 0 ? 'text-red-700' : ''}>{t.marks || ''}</td></tr>)}</tbody></table></div>
          <div className="card" data-bid-history><h3 className="mb-2 font-semibold">Bids</h3>
            {st.bids.length ? <ul className="space-y-1 text-sm">{st.bids.map((b, i) => <li key={i} className={b.ok ? '' : 'text-red-700 line-through'}><b>{b.amount}</b> – {b.team}{b.note ? <span className="ml-1 text-xs no-underline">({b.note})</span> : null}</li>)}</ul> : <p className="text-sm text-slate-500">No bids for this player yet.</p>}</div>
          <div className="card"><h3 className="mb-2 font-semibold">Last results</h3>
            {st.recent.length ? <ul className="space-y-1 text-sm">{st.recent.map((r, i) => <li key={i}>{r.status === 'SOLD' ? '✅' : '➖'} {r.name}{r.status === 'SOLD' ? ` → ${r.team} (${r.price})` : ' – unsold'}</li>)}</ul> : <p className="text-sm text-slate-500">Nothing sold yet.</p>}</div>
        </aside>
      </div>
    </div>
  );
}
