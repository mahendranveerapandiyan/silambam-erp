import Link from 'next/link';
import { requireUser, can } from '@/lib/auth';
import { ENTITIES } from '@/lib/entities';
import { PageHeader, Empty } from '@/components/ui';

/** Configuration › Excel Upload: every setup page that can be filled from Excel. */
export default async function ExcelIndex() {
  const u = await requireUser();
  const list = Object.values(ENTITIES).filter((e) => can(u, e.priv, 'WRITE'));
  const groups = [...new Set(list.map((e) => e.group))];
  return (
    <div className="max-w-5xl">
      <PageHeader title="Excel Upload" subtitle="Create, update and delete setup records from Excel. Students and staff have their own Bulk Upload under Students and Staff." />
      {!list.length && <Empty>You may not change any setup records.</Empty>}
      <div className="grid gap-4 md:grid-cols-3">
        {groups.map((g) => (
          <div key={g} className="card"><h2 className="h2">{g}</h2>
            <ul className="space-y-1 text-sm">{list.filter((e) => e.group === g).map((e) => <li key={e.key}><Link className="link" href={`/setup/${e.key}/excel`}>{e.plural}</Link></li>)}</ul></div>
        ))}
      </div>
    </div>
  );
}
