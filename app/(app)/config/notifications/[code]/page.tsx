import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePriv } from '@/lib/auth';
import { defOf, fieldsOf, renderTemplate } from '@/lib/notificationCatalog';
import { templateFor } from '@/lib/notificationTemplates';
import { PageHeader, Flash, Back, type SP } from '@/components/ui';
import { ConfirmButton } from '@/components/client';
import { NotificationEditor } from '@/components/NotificationEditor';
import { saveNotificationTemplate, resetNotificationTemplate } from '../../actions';

/** One automatic notification: on / off, title and message with fields. */
export default async function NotificationMessage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: SP }) {
  const u = await requirePriv('CD_NOTIFICATION_TEMPLATE_PRV');
  const { code } = await params;
  const d = defOf(code);
  if (!d) notFound();
  const t = (await templateFor(u.enterpriseId, code))!;
  const fields = fieldsOf(d);
  const sample = Object.fromEntries(fields.map((f) => [f.key, f.sample]));
  const back = `/config/notifications/${code}`;
  return (
    <div className="max-w-6xl">
      <PageHeader title={d.label} subtitle={<>{d.module} · sent to: {d.to}</>} actions={<Link href="/config/notifications" className="btn">All notifications</Link>} />
      <Flash sp={await searchParams} />
      <form action={saveNotificationTemplate.bind(null, code)} className="card mb-4 space-y-4" key={`${t.title}|${t.body}|${t.enabled}`}>
        <Back to={back} />
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="enabled_flag" value="Y" defaultChecked={t.enabled} /> Send this notification</label>
        {code.startsWith('APPROVAL') && <p className="text-sm text-amber-700">Approvers rely on this message to know a request is waiting – turn it off only if they check My Approvals themselves.</p>}
        <NotificationEditor fields={fields} title={t.title} body={t.body} />
        <div className="flex gap-2"><button className="btn btn-primary">Save</button></div>
      </form>
      <div className="card">
        <div className="mb-1 text-sm font-semibold">Standard wording</div>
        <div className="text-sm"><b>{d.title}</b><br />{d.body || <span className="text-slate-400">(no message)</span>}</div>
        <div className="mt-1 text-xs text-slate-500">e.g. “{renderTemplate(d.title, sample)}”</div>
        {t.custom && <form action={resetNotificationTemplate.bind(null, code)} className="mt-3"><Back to={back} /><ConfirmButton className="btn" message="Go back to the standard wording (and turn it on)?">Reset to standard wording</ConfirmButton></form>}
      </div>
    </div>
  );
}
