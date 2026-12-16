import Link from 'next/link';
import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { NOTIFICATIONS, fieldsOf, renderTemplate } from '@/lib/notificationCatalog';
import { PageHeader, Flash, Badge, type SP } from '@/components/ui';

/** Configuration › Notification Messages: every automatic notification, its wording and whether it is sent. */
export default async function NotificationMessages({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_NOTIFICATION_TEMPLATE_PRV');
  const custom = new Map((await sql`select code, title_tpl, enabled_flag from notification_template where enterprise_id = ${u.enterpriseId}`).map((r) => [r.code as string, r]));
  const modules = [...new Set(NOTIFICATIONS.map((n) => n.module))];
  return (
    <div className="max-w-6xl">
      <PageHeader title="Notification Messages" subtitle="The notifications the app sends by itself (bell and phone notifications). Open one to change its title and message, add or remove fields, or turn it off." />
      <Flash sp={await searchParams} />
      {modules.map((m) => (
        <div key={m} className="card mb-4">
          <h2 className="h2 mb-2">{m}</h2>
          <table className="tbl"><thead><tr><th>Notification</th><th>Sent to</th><th>Title now (sample)</th><th>Status</th></tr></thead>
            <tbody>{NOTIFICATIONS.filter((n) => n.module === m).map((n) => {
              const c = custom.get(n.code);
              const sample = Object.fromEntries(fieldsOf(n).map((f) => [f.key, f.sample]));
              return (
                <tr key={n.code} data-code={n.code}>
                  <td><Link href={`/config/notifications/${n.code}`} className="link font-medium">{n.label}</Link></td>
                  <td className="text-sm text-slate-600">{n.to}</td>
                  <td className="text-sm">{renderTemplate(c?.title_tpl ?? n.title, sample)}</td>
                  <td>{c?.enabled_flag === 'N' ? <Badge color="red">Off</Badge> : <Badge color="green">On</Badge>} {c && <Badge color="blue">Customised</Badge>}</td>
                </tr>
              );
            })}</tbody></table>
        </div>
      ))}
      <p className="text-sm text-slate-500">Messages you write yourself – mass messages to students / staff and the FYI notices of approval rules – are not listed here; their wording is entered where they are sent.</p>
    </div>
  );
}
