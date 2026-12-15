import 'server-only';
import webpush from 'web-push';
import { sql } from './db';

/*
 * Web push: every bell notification is also sent to the phones / browsers where the person turned on
 * notifications (free – it uses the browsers' own push services). The keys are made once and kept in
 * the database. Notifications are pushed shortly after they are saved, so one from a cancelled change
 * (rolled-back transaction) is never sent.
 */

let keys: { publicKey: string; privateKey: string } | null = null;
export async function vapidKeys() {
  if (keys) return keys;
  let [k] = await sql`select public_key, private_key from push_config where id = 1`;
  if (!k) {
    const g = webpush.generateVAPIDKeys();
    await sql`insert into push_config (id, public_key, private_key) values (1, ${g.publicKey}, ${g.privateKey}) on conflict (id) do nothing`;
    [k] = await sql`select public_key, private_key from push_config where id = 1`;
  }
  keys = { publicKey: k.public_key, privateKey: k.private_key };
  return keys;
}

export async function saveSubscription(userId: string, sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }, userAgent: string | null) {
  if (!sub.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) throw new Error('Invalid subscription');
  await sql`insert into push_subscription (user_id, endpoint, p256dh, auth, user_agent) values (${userId}, ${sub.endpoint}, ${sub.keys.p256dh}, ${sub.keys.auth}, ${userAgent?.slice(0, 300) ?? null})
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, failures = 0`;
}
export async function removeSubscription(userId: string, endpoint: string) {
  await sql`delete from push_subscription where user_id = ${userId} and endpoint = ${endpoint}`;
}

let running = false;
/** Push the saved notifications that have not been pushed yet. */
export async function sendPending() {
  if (running) return 0;
  running = true;
  let sent = 0;
  try {
    const k = await vapidKeys();
    const contact = process.env.PUSH_CONTACT || 'mailto:admin@example.com';
    const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || undefined; // servers that reach the internet through a proxy
    for (;;) {
      const batch = await sql.begin(async (tx) => {
        const rows = await tx`select id, user_id, title, body, link, category from notification
          where pushed_at is null and created_at > now() - interval '1 day' order by id limit 200 for update skip locked`;
        if (rows.length) await tx`update notification set pushed_at = now() where id in ${tx(rows.map((r) => r.id))}`;
        return rows;
      });
      if (!batch.length) break;
      const subs = await sql`select * from push_subscription where user_id in ${sql([...new Set(batch.map((r) => String(r.user_id)))])}`;
      for (const n of batch) {
        const payload = JSON.stringify({ title: n.title, body: n.body ?? '', url: n.link || '/', tag: `n${n.id}` });
        for (const s of subs.filter((x) => String(x.user_id) === String(n.user_id))) {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
              { vapidDetails: { subject: contact, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 24 * 3600, timeout: 10000, ...(proxy ? { proxy } : {}) });
            await sql`update push_subscription set last_sent_at = now(), failures = 0 where id = ${s.id}`;
            sent++;
          } catch (e: any) {
            // gone (unsubscribed / app removed): forget it; other errors: give up after a few tries
            if (e?.statusCode === 404 || e?.statusCode === 410) await sql`delete from push_subscription where id = ${s.id}`;
            else await sql`update push_subscription set failures = failures + 1 where id = ${s.id}`;
            if (!(e?.statusCode === 404 || e?.statusCode === 410)) console.error('Push failed', e?.statusCode ?? e?.message);
          }
        }
      }
      await sql`delete from push_subscription where failures >= 20`;
    }
  } catch (e) {
    console.error('Push sending failed', e);
  } finally {
    running = false;
  }
  return sent;
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** Push soon (after the saving transaction has finished). */
export function kickPush(delayMs = 1500) {
  if (timer) return;
  timer = setTimeout(() => { timer = null; void sendPending(); }, delayMs);
}
