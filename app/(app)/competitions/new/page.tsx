import { requirePriv } from '@/lib/auth';
import { sql } from '@/lib/db';
import { sportsOf } from '@/lib/competitions';
import { STEPS } from '@/lib/cmpCompetition';
import { PageHeader, Flash, type SP } from '@/components/ui';
import { Train } from '@/components/cmp/Train';
import { DetailsForm } from '../DetailsForm';

export default async function NewCompetition({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_COMPETITION_PRV', 'WRITE');
  const sports = await sportsOf(u.enterpriseId);
  const levels = await sql`select l.* from cmp_level l join cmp_sport s on s.id = l.sport_id where s.enterprise_id = ${u.enterpriseId} and l.active_flag = 'Y' order by s.name, l.level_no`;
  const teams = await sql`select * from cmp_team where enterprise_id = ${u.enterpriseId} and active_flag = 'Y' order by name`;
  return (
    <div className="max-w-6xl">
      <PageHeader title="Create Competition" subtitle="Seven steps: details, arenas & staff, categories, format & evaluation, fees, dates & notifications, then publish." />
      <Flash sp={await searchParams} />
      <Train steps={STEPS} step={1} reached={1} href={() => null} />
      <DetailsForm c={null} sports={sports} levels={levels} teams={teams} chosenTeams={[]} back="/competitions/new" />
    </div>
  );
}
