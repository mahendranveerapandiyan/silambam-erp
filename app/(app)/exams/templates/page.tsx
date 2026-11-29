import { requirePriv } from '@/lib/auth';
import type { SP } from '@/components/ui';
import { TemplateManager } from '@/components/TemplateManager';

/** Exams › Evaluation Templates (exam subjects). */
export default async function ExamTemplates({ searchParams }: { searchParams: SP }) {
  const u = await requirePriv('CD_EVALUATION_TEMPLATE_PRV');
  return <TemplateManager u={u} sp={await searchParams} kind="EXAM" />;
}
