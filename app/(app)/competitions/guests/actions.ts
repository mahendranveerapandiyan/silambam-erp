'use server';
import { sql } from '@/lib/db';
import { requirePriv } from '@/lib/auth';
import { act, backOf, formObj } from '@/lib/util';
import { photoToJpeg } from '@/lib/images';
import { normId } from '@/lib/identifiers';
import { nextGuestNumber } from '@/lib/cmpGuests';
import { readGuestUpload, runGuestRows, type GuestRow, type GuestOutcome } from '@/lib/guestExcel';

const P = 'CD_COMPETITION_GUEST_PRV';
const numOrNull = (v: string | null | undefined, what: string, max: number) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > max) throw new Error(`Enter a valid ${what}`);
  return n;
};

export async function saveSchool(id: string | null, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, '/competitions/guests?tab=schools'), async () => {
    const o = formObj(fd);
    if (!o.name) throw new Error('Enter the school name');
    const [dup] = await sql`select 1 from cmp_school where enterprise_id = ${u.enterpriseId} and lower(name) = lower(${o.name}) and id <> ${id ?? 0}`;
    if (dup) throw new Error(`${o.name} is already in the list`);
    const v = { name: o.name, place: o.place, contact_name: o.contact_name, phone: o.phone, email: o.email, coach: o.coach, active_flag: o.active_flag === 'N' ? 'N' : 'Y', last_updated_by: u.username, last_update_date: new Date() };
    if (id) await sql`update cmp_school set ${sql(v)} where id = ${id} and enterprise_id = ${u.enterpriseId}`;
    else await sql`insert into cmp_school ${sql({ ...v, enterprise_id: u.enterpriseId, created_by: u.username })}`;
    return { msg: `${o.name} saved.` };
  });
}

/** Add or change a guest participant. The identity number must be unique; a same name + date of birth + school needs confirming. */
export async function saveGuest(id: string | null, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, id ? `/competitions/guests/${id}` : '/competitions/guests'), async () => {
    const o = formObj(fd);
    if (!o.full_name) throw new Error('Enter the participant’s name');
    if (!o.date_of_birth) throw new Error('Enter the date of birth (age categories use it)');
    if (o.date_of_birth > new Date().toISOString().slice(0, 10)) throw new Error('The date of birth cannot be in the future');
    if (!o.gender_code) throw new Error('Choose the gender');
    const [sc] = o.school_id ? await sql`select id, name from cmp_school where id = ${o.school_id} and enterprise_id = ${u.enterpriseId}` : [];
    if (!sc) throw new Error('Choose the school (add it under the Schools tab first)');
    // identity number
    let idType: string | null = null, idNo: string | null = null, idNorm: string | null = null;
    if (o.id_number) {
      const [t] = o.id_type_code ? await sql`select meaning from lookup_value where lookup_type = 'IDENTIFICATION_TYPE' and lookup_code = ${o.id_type_code} and enabled_flag = 'Y'` : [];
      if (!t) throw new Error('Choose the identity type for the identity number');
      idType = o.id_type_code!; idNo = o.id_number.trim(); idNorm = normId(idNo);
      if (idNorm.length < 4) throw new Error(`${t.meaning}: enter the full number`);
      if (idType === 'AADHAAR' && !/^\d{12}$/.test(idNorm)) throw new Error('Aadhaar number must be 12 digits');
      const [same] = await sql`select guest_number, full_name from cmp_guest where enterprise_id = ${u.enterpriseId} and id_type_code = ${idType} and id_number_norm = ${idNorm} and id <> ${id ?? 0}`;
      if (same) throw new Error(`This ${t.meaning} number is already recorded for ${same.full_name} (${same.guest_number}) – use that record instead`);
    }
    if (!id && o.confirm_duplicate !== 'Y') {
      const [twin] = await sql`select guest_number from cmp_guest where enterprise_id = ${u.enterpriseId} and lower(full_name) = lower(${o.full_name}) and date_of_birth = ${o.date_of_birth} and school_id = ${sc.id}`;
      if (twin) throw new Error(`${o.full_name} (${o.date_of_birth}) of ${sc.name} is already recorded as ${twin.guest_number}. Use that record, or tick “save as a different person” if it is someone else.`);
    }
    const photo = await photoToJpeg(fd.get('photo'));
    const v = {
      school_id: sc.id, full_name: o.full_name.trim(), date_of_birth: o.date_of_birth, gender_code: o.gender_code, weight_kg: numOrNull(o.weight_kg, 'weight (kg)', 300), height_cm: numOrNull(o.height_cm, 'height (cm)', 260),
      standard: o.standard, contact_name: o.contact_name, phone: o.phone, id_type_code: idType, id_number: idNo, id_number_norm: idNorm, notes: o.notes,
      active_flag: o.active_flag === 'N' ? 'N' : 'Y', last_updated_by: u.username, last_update_date: new Date(), ...(photo ? { photo_mime: photo.mime, photo_data: photo.data } : {}),
    };
    if (id) {
      const [g] = await sql`update cmp_guest set ${sql(v)} where id = ${id} and enterprise_id = ${u.enterpriseId} returning guest_number`;
      if (!g) throw new Error('Guest not found');
      return { msg: `${v.full_name} (${g.guest_number}) saved.` };
    }
    const g = await sql.begin(async (tx) => {
      const no = await nextGuestNumber(tx as unknown as typeof sql, u.enterpriseId);
      return (await tx`insert into cmp_guest ${tx({ ...v, enterprise_id: u.enterpriseId, guest_number: no, created_by: u.username })} returning id, guest_number`)[0];
    });
    return { to: `/competitions/guests?school=${sc.id}`, msg: `${v.full_name} added as ${g.guest_number} – available for every competition from now on.` };
  });
}

// ------------------------------------------------------------------ Excel upload
/** Upload: every row is checked (nothing saved). */
export async function uploadGuestExcel(fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, '/competitions/guests/excel'), async () => {
    const f = fd.get('file');
    if (!(f instanceof File) || !f.size) throw new Error('Choose the filled-in Excel file');
    if (f.size > 5_000_000) throw new Error('The file is larger than 5 MB');
    const rows = await readGuestUpload(Buffer.from(await f.arrayBuffer()));
    const checked = await runGuestRows(u, rows, true);
    const stored = rows.map((r) => ({ ...r, check: checked.find((c) => c.row === r.row) }));
    const [j] = await sql`insert into bulk_job ${sql({ enterprise_id: u.enterpriseId, person_kind: 'SETUP', entity_key: 'cmp_guest', job_type: 'UPLOAD', title: f.name || 'Guests', rows: stored as any, created_by: u.username, created_by_user_id: u.id })} returning id`;
    const ok = checked.filter((c) => c.ok).length;
    return { to: `/competitions/guests/excel?job=${j.id}`, msg: `${rows.length} row(s) checked: ${ok} ready${ok < rows.length ? `, ${rows.length - ok} with problems` : ''}. Nothing is saved until you import.` };
  });
}

/** Import the rows that passed the check. */
export async function importGuestExcel(jobId: string, fd: FormData) {
  const u = await requirePriv(P, 'WRITE');
  await act(backOf(fd, `/competitions/guests/excel?job=${jobId}`), async () => {
    const [j] = await sql`update bulk_job set status_code = 'DONE', finished_at = now() where id = ${jobId} and enterprise_id = ${u.enterpriseId} and entity_key = 'cmp_guest' and status_code = 'CHECKED' returning rows`;
    if (!j) throw new Error('This upload has already been imported (or was not found)');
    const rows = (j.rows as (GuestRow & { check?: GuestOutcome })[]).filter((r) => r.check?.ok).map((r) => ({ row: r.row, values: r.values }));
    const results = await runGuestRows(u, rows, false);
    await sql`update bulk_job set results = ${results as any} where id = ${jobId}`;
    const made = results.filter((r) => r.ok && r.action === 'Create').length, upd = results.filter((r) => r.ok && r.action === 'Update').length, bad = results.filter((r) => !r.ok).length;
    return { msg: `${made} guest(s) added, ${upd} updated${bad ? `, ${bad} failed` : ''}.` };
  });
}
