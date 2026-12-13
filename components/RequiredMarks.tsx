import { requiredFields } from '@/lib/fieldRules';
import { ApplyRequired } from './ApplyRequired';

/** Marks the fields made mandatory on this page (Configuration › Mandatory Fields) as required, with *. */
export async function RequiredMarks({ enterpriseId, page, scope, unless }: { enterpriseId: string; page: string; scope?: string; unless?: string }) {
  const names = (await requiredFields(enterpriseId, page)).map((x) => x.name);
  return names.length ? <ApplyRequired names={names} scope={scope} unless={unless} /> : null;
}
