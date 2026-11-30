import Link from 'next/link';
import { Badge, Empty } from '@/components/ui';
import { fmtDate, fmtDateTime } from '@/lib/util';
import { TYPE_LABEL, STATUS_COLOR, daysLeft, type ReqType } from '@/lib/itemRequests';

const STATUS: Record<string, string> = { PENDING: 'Waiting for approval', APPROVED: 'Approved – to hand over', REJECTED: 'Rejected', CANCELLED: 'Cancelled', ISSUED: 'Handed over', RETURNED: 'Surrendered', CLOSED: 'Closed' };

/** Due / overdue badge of an Item Pass that is out. */
export function DueBadge({ r }: { r: Record<string, any> }) {
  if (r.request_type !== 'PASS' || r.status_code !== 'ISSUED' || !r.to_date) return null;
  const d = daysLeft(r.to_date);
  return d < 0 ? <Badge color="red">{-d} day(s) overdue</Badge> : d <= 3 ? <Badge color="amber">due {d === 0 ? 'today' : `in ${d} day(s)`}</Badge> : null;
}

export function ItemRequestTable({ rows, staff = false }: { rows: Record<string, any>[]; staff?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="tbl">
        <thead><tr><th>Request</th>{staff && <th>Staff</th>}<th>Type</th><th>Items</th><th>Period</th><th>Status</th><th>Requested</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}>
            <td><Link className="link font-medium" href={`/item-requests/${r.id}`}>{r.request_number}</Link></td>
            {staff && <td>{r.staff_name}<div className="text-xs text-slate-500">{r.bu_name}</div></td>}
            <td className="text-sm">{TYPE_LABEL[r.request_type as ReqType]}</td>
            <td className="text-sm">{r.items}</td>
            <td className="whitespace-nowrap text-sm">{r.request_type === 'PASS' ? <>{fmtDate(r.from_date)} → {fmtDate(r.to_date)}</> : '—'}</td>
            <td><Badge color={STATUS_COLOR[r.status_code]}>{STATUS[r.status_code] ?? r.status_code}</Badge> <DueBadge r={r} /></td>
            <td className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(r.creation_date)}</td>
          </tr>))}</tbody>
      </table>
      {!rows.length && <Empty>No requests.</Empty>}
    </div>
  );
}
export { STATUS as ITEM_STATUS_LABEL };
