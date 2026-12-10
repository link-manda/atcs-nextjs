import type { CCTVChannel } from '@/types/cctv';

/** Endpoint katalog perangkat ATCS Denpasar. */
export const DENPASAR_API_URL = 'https://atcs.denpasarkota.go.id/api/v3/pv/ldevice';

/**
 * Kredensial bawaan. Endpoint ini memakai CORS `*` sehingga kunci yang sama
 * memang dapat dibaca siapa pun; nilai ini dipakai sebagai fallback bila
 * environment variable tidak diset.
 */
export const DEFAULT_DENPASAR_CLIENT_ID = 'a194e6ae-d4dd-4b62-a0ac-388922f09303';
export const DEFAULT_DENPASAR_CLIENT_SECRET =
  'f430fde38a031fb657a2a7d6f84644a9aed767a4c22314d4b7c565648acc2396';

export interface RawDenpasarCamera {
  nama?: string;
  nama_alias?: string;
  url_proxy_hls?: string;
}

export interface RawDenpasarLocation {
  id_lokasi: number;
  lat_lokasi?: number | string | null;
  lon_lokasi?: number | string | null;
  tb_device_lokasi?: RawDenpasarCamera[];
}

export interface DenpasarApiResponse {
  data?: RawDenpasarLocation[];
}

function toCoordinate(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Mengubah payload `/api/v3/pv/ldevice` menjadi kanal CCTV yang siap dipakai.
 * Murni tanpa I/O supaya bisa dijalankan di server maupun browser.
 */
export function mapDenpasarDevices(
  payload: DenpasarApiResponse | null | undefined
): CCTVChannel[] {
  const channels: CCTVChannel[] = [];

  if (!payload || !Array.isArray(payload.data)) return channels;

  for (const lokasi of payload.data) {
    if (!lokasi?.tb_device_lokasi || !Array.isArray(lokasi.tb_device_lokasi)) continue;

    lokasi.tb_device_lokasi.forEach((cam, idx) => {
      const rawUrl = (cam.url_proxy_hls || '').trim().replace(/\/+$/, '');
      if (!rawUrl) return;

      channels.push({
        cctv_id: parseInt(`999${lokasi.id_lokasi}${idx}`),
        ch_id: `DPS-${lokasi.id_lokasi}-${idx}`,
        ch_name: cam.nama_alias || cam.nama || 'Denpasar CCTV',
        lat: toCoordinate(lokasi.lat_lokasi),
        lng: toCoordinate(lokasi.lon_lokasi),
        streaming_url: `${rawUrl}/index.m3u8`,
        player_type: 'video',
        region: 'Denpasar',
      });
    });
  }

  return channels;
}

/**
 * Header yang dibutuhkan endpoint ATCS. Dipisah dari pemanggilan agar bisa
 * dipakai jalur server (`DENPASAR_CLIENT_ID`) maupun browser
 * (`NEXT_PUBLIC_DENPASAR_CLIENT_ID`).
 */
export function buildDenpasarHeaders(credentials: {
  clientId?: string;
  clientSecret?: string;
}): Record<string, string> {
  return {
    Accept: 'application/json',
    'x-client-id': credentials.clientId || DEFAULT_DENPASAR_CLIENT_ID,
    'x-client-secret': credentials.clientSecret || DEFAULT_DENPASAR_CLIENT_SECRET,
  };
}
