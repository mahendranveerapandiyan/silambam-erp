'use client';
import { useEffect, useState } from 'react';

/*
 * "Notifications on this phone": registers the service worker, asks the browser for permission and
 * sends the subscription to the server. On iPhone this works only once the app is added to the Home Screen.
 */
type State = 'loading' | 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on' | 'busy';

const b64ToBytes = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

export function PushToggle({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<State>('loading');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { setState(ios && !standalone ? 'ios-install' : 'unsupported'); return; }
      if (Notification.permission === 'denied') { setState('denied'); return; }
      const reg = await navigator.serviceWorker.register('/sw.js');
      const sub = await reg.pushManager.getSubscription();
      if (sub) { fetch('/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub) }).catch(() => {}); }
      setState(sub ? 'on' : 'off');
    })().catch(() => setState('unsupported'));
  }, []);

  const turnOn = async () => {
    setState('busy'); setMsg('');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setState(perm === 'denied' ? 'denied' : 'off'); return; }
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const { key } = await (await fetch('/api/push/key')).json();
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
      const r = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub) });
      if (!r.ok) throw new Error('save');
      setState('on'); setMsg('Notifications are on for this device.');
    } catch {
      setState('off'); setMsg('Could not turn on notifications on this device – please try again.');
    }
  };
  const turnOff = async () => {
    setState('busy');
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) { await fetch('/api/push/unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) }); await sub.unsubscribe(); }
    setState('off'); setMsg('Notifications are off for this device.');
  };
  const test = async () => {
    const r = await fetch('/api/push/test', { method: 'POST' });
    setMsg(r.ok ? 'Test sent – it should appear in a few seconds.' : 'Could not send the test.');
  };

  if (state === 'loading' || (compact && (state === 'on' || state === 'unsupported'))) return null;
  return (
    <div className={`rounded-xl border p-3 text-sm ${state === 'on' ? 'border-green-200 bg-green-50' : 'border-blue-200 bg-blue-50'}`} data-push={state}>
      {state === 'on' && <div className="flex flex-wrap items-center gap-2"><span>🔔 Notifications are <b>on</b> for this device.</span>
        <button type="button" className="btn btn-sm" onClick={test}>Send a test</button><button type="button" className="btn btn-sm" onClick={turnOff}>Turn off</button></div>}
      {(state === 'off' || state === 'busy') && <div className="flex flex-wrap items-center gap-2"><span>🔔 Get school notices, results and fee reminders as notifications on this phone.</span>
        <button type="button" className="btn btn-primary btn-sm" onClick={turnOn} disabled={state === 'busy'}>{state === 'busy' ? 'Please wait…' : 'Turn on notifications'}</button></div>}
      {state === 'ios-install' && <span>🔔 To get notifications on iPhone: tap <b>Share</b> → <b>Add to Home Screen</b>, open the app from the Home Screen and turn notifications on there (iOS 16.4 or newer).</span>}
      {state === 'denied' && <span>🔔 Notifications are blocked for this site. Allow them in the browser&apos;s site settings (tap the lock / ⓘ next to the address), then reload.</span>}
      {state === 'unsupported' && <span>This browser cannot show notifications. Use Chrome on Android, or add the app to the Home Screen on iPhone.</span>}
      {msg && <div className="mt-1 text-xs text-slate-600">{msg}</div>}
    </div>
  );
}
