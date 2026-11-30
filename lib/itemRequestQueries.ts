import 'server-only';
import { sql } from './db';

/** Item requests with their item list, staff name and business unit. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const itemRequestRows = (where: any, limit = 200) => sql`
  select r.*,
    (select string_agg(i.name || coalesce(' ' || i.size_label, '') || ' × ' || trim(to_char(l.quantity, 'FM999990.##')), ', ' order by l.id) from item_request_line l join item i on i.id = l.item_id where l.request_id = r.id) items,
    (select trim(concat_ws(' ', first_name, last_name)) from person_f x where x.id = r.person_id order by effective_start_date desc limit 1) staff_name,
    (select name from business_unit_f b where b.id = r.business_unit_id order by effective_start_date desc limit 1) bu_name
  from item_request r where ${where} order by r.creation_date desc, r.id desc limit ${limit}`;
