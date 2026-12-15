import sharp from 'sharp';
import { sql } from '@/lib/db';

/** App / notification icon: the school logo on a white square (or the initials when there is no logo). */
export async function GET(_req: Request, { params }: { params: Promise<{ size: string }> }) {
  const size = Math.min(512, Math.max(48, Number((await params).size) || 192));
  const [e] = await sql`select logo_data, coalesce(short_name, name) name from enterprise order by (logo_data is not null) desc, id limit 1`;
  let png: Buffer;
  if (e?.logo_data) {
    const inner = Math.round(size * 0.8);
    const logo = await sharp(e.logo_data).resize(inner, inner, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } }).png().toBuffer();
    png = await sharp({ create: { width: size, height: size, channels: 4, background: '#ffffff' } }).composite([{ input: logo, gravity: 'center' }]).png().toBuffer();
  } else {
    const initials = String(e?.name ?? 'cD').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="#7a1f1f"/><text x="50%" y="54%" font-family="Arial" font-weight="700" font-size="${size * 0.42}" fill="#fff" text-anchor="middle" dominant-baseline="middle">${initials.replace(/[<&>]/g, '')}</text></svg>`;
    png = await sharp(Buffer.from(svg)).png().toBuffer();
  }
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' } });
}
