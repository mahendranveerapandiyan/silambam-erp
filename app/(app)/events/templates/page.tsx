import { requirePriv } from '@/lib/auth';
import type { SP } from '@/components/ui';
import { TemplateManager } from '@/components/TemplateManager';

/** Events › Event Evaluation Templates (per game type and flow). */
export default async function EventTemplates({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_GAME_SETUP_PRV');
  return <TemplateManager u={u} sp={await searchParams} kind="EVENT" />;
}
