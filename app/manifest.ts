import type { MetadataRoute } from 'next';
import { enterpriseInfo } from '@/lib/theme';

/** Installable app ("Add to Home Screen") – needed for notifications on iPhone and nicer on Android. */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const e = await enterpriseInfo();
  return {
    name: e?.name ? `${e.name} · caMpus dAy` : 'caMpus dAy', short_name: e?.short_name || 'caMpus dAy',
    start_url: '/', display: 'standalone', background_color: '#f5f3ef', theme_color: '#7a1f1f',
    icons: [
      { src: '/api/app-icon/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/api/app-icon/512', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}
