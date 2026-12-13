import { requiredFields, hiddenFields } from '@/lib/fieldRules';
import { ApplyRequired } from './ApplyRequired';

/**
 * Applies Configuration › Field Settings to the page: fields made mandatory get `required` and *,
 * hidden fields are not shown (their saved value is kept).
 */
export async function RequiredMarks({ enterpriseId, page, scope, unless }: { enterpriseId: string; page: string; scope?: string; unless?: string }) {
  const names = (await requiredFields(enterpriseId, page)).map((x) => x.name);
  const hidden = (await hiddenFields(enterpriseId, page)).flatMap((x) => [x.name, ...(x.also ?? [])]);
  return names.length || hidden.length ? <ApplyRequired names={names} hidden={hidden} scope={scope} unless={unless} /> : null;
}
