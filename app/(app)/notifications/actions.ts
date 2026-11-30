'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';

export async function markRead(id: string | null, fd: FormData) {
  const u = await requireUser();
  const unread = fd.get('_unread') === '1';
  if (id) await sql`update notification set read_at = ${unread ? null : sql`now()`} where id = ${id} and user_id = ${u.id}`;
  else await sql`update notification set read_at = now() where user_id = ${u.id} and read_at is null`;
  revalidatePath('/', 'layout');
  redirect(String(fd.get('_back') || '/notifications'));
}

export async function clearRead(fd: FormData) {
  const u = await requireUser();
  await sql`delete from notification where user_id = ${u.id} and read_at is not null`;
  revalidatePath('/', 'layout');
  redirect(String(fd.get('_back') || '/notifications').split('?')[0] + '?ok=' + encodeURIComponent('Read notifications have been cleared.'));
}
