'use server';
import { codeRule, takeCode } from '@/lib/structureCodes';
import { sql } from '@/lib/db';
import { requireUser, requirePriv, can, canAny, type SessionUser } from '@/lib/auth';
import { getEntity, type Entity } from '@/lib/entities';
import { dtChange, dtCorrectVersion, dtDeleteLatest, dtEndDate, dtSpan } from '@/lib/dt';
import { assertDependentsWithin, assertRefsEffective, usages } from '@/lib/integrity';
import { act, backOf, formObj } from '@/lib/util';
import { parseAttributes } from '@/lib/fields';
import { fieldRules } from '@/lib/fieldRules';
import { validateEntity } from '@/lib/entityRules';
import type { Tx } from '@/lib/db';
import { title, nameOf, keepLocked, parse, fmt, createRecord, updateRecord, deleteRecord } from '@/lib/setupRecords';

export async function createEntity(key: string, fd: FormData) {
  const u = await requirePriv(getEntity(key)!.priv, 'WRITE');
  const e = getEntity(key)!;
  await act(backOf(fd), async () => {
    const o = formObj(fd);
    const auto = (await codeRule(u.enterpriseId, key))?.method_code === 'AUTO';
    let r = { id: '', code: '', vals: {} as Record<string, any> };
    await sql.begin(async (tx) => { r = await createRecord(tx as unknown as Tx, u, e, fd, o.effective_start_date ?? ''); });
    return { to: `/setup/${key}/${r.id}`, msg: `${title(e, r.vals.name)} has been created${auto ? ` with code ${r.code}` : ''}.` };
  });
}

/** Update (new version from a date) or correct the version current on that date. */
export async function updateEntity(key: string, id: string, fd: FormData) {
  const u = await requirePriv(getEntity(key)!.priv, 'WRITE');
  const e = getEntity(key)!;
  await act(backOf(fd), async () => {
    const o = formObj(fd);
    const mode = o.mode === 'CORRECT' ? 'CORRECT' : 'UPDATE';
    let vals: Record<string, any> = {};
    await sql.begin(async (tx) => { vals = (await updateRecord(tx as unknown as Tx, u, e, id, fd, o.effective_date ?? '', mode)).vals; });
    return { msg: mode === 'CORRECT' ? `${title(e, vals.name)} has been corrected.` : `${title(e, vals.name)} has been updated from ${fmt(o.effective_date!)}.` };
  });
}

/** Correct a specific saved version, including moving its effective start date. */
export async function correctVersion(key: string, id: string, versionStart: string, fd: FormData) {
  const u = await requirePriv(getEntity(key)!.priv, 'WRITE');
  const e = getEntity(key)!;
  await act(backOf(fd), async () => {
    const o = formObj(fd);
    const newStart = o.effective_start_date;
    if (!newStart) throw new Error('Effective start date is required');
    const vals = await parse(e, fd, u.enterpriseId);
    await sql.begin(async (tx) => {
      await keepLocked(tx, e, id, vals);
      await assertRefsEffective(tx, key, vals, newStart);
      await validateEntity(tx, key, vals, { id, date: newStart });
      const r = await dtCorrectVersion(tx, e.table, id, versionStart, newStart, vals, u.username);
      // moving the record's very first start later must not orphan records that use it
      if (r.isFirst && newStart > versionStart) await assertDependentsWithin(tx, e.table, id, newStart, null, `start this ${e.label.toLowerCase()} on ${newStart}`);
    });
    return { to: `/setup/${key}/${id}?version=${newStart}`, msg: newStart === versionStart ? `${title(e, vals.name)} has been corrected.` : `${title(e, vals.name)} has been corrected; this version now starts ${fmt(newStart)}.` };
  });
}

export async function endDateEntity(key: string, id: string, fd: FormData) {
  await requirePriv(getEntity(key)!.priv, 'WRITE');
  const e = getEntity(key)!;
  await act(backOf(fd), async () => {
    const d = formObj(fd).end_date;
    if (!d) throw new Error('End date is required');
    await sql.begin(async (tx) => {
      await assertDependentsWithin(tx, e.table, id, null, d, `end-date this ${e.label.toLowerCase()} on ${d}`);
      await dtEndDate(tx, e.table, id, d);
    });
    return { msg: `${title(e, await nameOf(e, id))} has been end-dated on ${fmt(d)}.` };
  });
}

export async function deleteLatestVersion(key: string, id: string, fd: FormData) {
  await requirePriv(getEntity(key)!.priv, 'WRITE');
  const e = getEntity(key)!;
  await act(backOf(fd), async () => {
    await sql.begin(async (tx) => {
      await dtDeleteLatest(tx, e.table, id);
      const span = await dtSpan(tx, e.table, id);
      await assertDependentsWithin(tx, e.table, id, span.start, span.end, 'remove the latest version');
    });
    return { to: `/setup/${key}/${id}`, msg: `The latest change to ${title(e, await nameOf(e, id))} has been removed.` };
  });
}

/** Delete a record completely – only when nothing uses it. */
export async function deleteEntity(key: string, id: string, fd: FormData) {
  const u = await requirePriv(getEntity(key)!.priv, 'WRITE');
  const e = getEntity(key)!;
  await act(backOf(fd), async () => {
    const name = await nameOf(e, id);
    await sql.begin((tx) => deleteRecord(tx as unknown as Tx, u, e, id));
    return { to: `/setup/${key}`, msg: `${title(e, name)} has been deleted.` };
  });
}
