import 'server-only';

import { cache } from 'react';
import { detectPlayerType, detectRegion } from '@/lib/cctv-utils';
import { classifyDenpasarResponse, classifyNetworkFailure } from '@/lib/cctv-source-status';
import {
  DENPASAR_API_URL,
  buildDenpasarHeaders,
  mapDenpasarDevices,
  type DenpasarApiResponse,
} from '@/lib/denpasar-catalog';
import type { CCTVChannel, CCTVSourceHealth, CCTVSourceStatus } from '@/types/cctv';

const DEFAULT_CCTV_API_URL = 'https://balisatudata.baliprov.go.id/api/v1/report-cctv';
const CCTV_REVALIDATE_SECONDS = 900;

/**
 * Hasil satu sumber data. `status` membuat kegagalan terlihat oleh UI, bukan
 * ditelan diam-diam menjadi array kosong.
 */
interface SourceResult {
  status: CCTVSourceStatus;
  channels: CCTVChannel[];
  detail?: string;
}

interface RawCCTVEntry {
  cctv_id?: number | string;
  ch_id?: string | null;
  ch_name?: string;
  lat?: number | string | null;
  lng?: number | string | null;
  streaming_url?: string;
}

interface CCTVApiResponse {
  data?: RawCCTVEntry[] | Record<string, RawCCTVEntry>;
}

function toNullableNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeEntries(rawData: CCTVApiResponse['data']): RawCCTVEntry[] {
  if (!rawData) return [];
  if (Array.isArray(rawData)) return rawData;
  return Object.values(rawData);
}

function mapToChannel(entry: RawCCTVEntry): CCTVChannel {
  const cctvId = Number(entry.cctv_id);
  const chName = (entry.ch_name ?? '').trim();
  let streamingUrl = (entry.streaming_url ?? '').trim();
  const lat = toNullableNumber(entry.lat);
  const lng = toNullableNumber(entry.lng);

  if (!Number.isFinite(cctvId) || cctvId <= 0) {
    throw new Error('Invalid cctv_id in API payload');
  }

  if (!chName || !streamingUrl) {
    throw new Error(`Invalid channel payload for CCTV ${cctvId}`);
  }

  // Rewrite Bali Satu Data transcode iframe wrapper to proxied native HLS m3u8
  const transcodeMatch = streamingUrl.match(/transcode\.baliprov\.go\.id\/cctv-player\.html\?id=([^&]+)/i);
  if (transcodeMatch) {
    const camId = transcodeMatch[1];
    const m3u8Url = `https://transcode.baliprov.go.id/cctv/${camId}/index.m3u8`;
    streamingUrl = `/api/proxy/hls?url=${encodeURIComponent(m3u8Url)}`;
  }



  return {
    cctv_id: cctvId,
    ch_id: entry.ch_id ?? null,
    ch_name: chName,
    lat,
    lng,
    streaming_url: streamingUrl,
    player_type: detectPlayerType(streamingUrl),
    region: detectRegion({
      ch_name: chName,
      streaming_url: streamingUrl,
      lat,
      lng,
    }),
  };
}

const loadCCTVChannels = cache(async (): Promise<SourceResult> => {
  try {
    const endpoint = process.env.CCTV_API_URL ?? DEFAULT_CCTV_API_URL;
    const response = await fetch(endpoint, {
      next: { revalidate: CCTV_REVALIDATE_SECONDS },
      headers: {
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      return {
        status: 'unavailable',
        channels: [],
        detail: `Bali Satu Data membalas HTTP ${response.status}.`,
      };
    }

    const payload = (await response.json()) as CCTVApiResponse;
    const entries = normalizeEntries(payload.data);

    if (!entries.length) {
      return {
        status: 'unavailable',
        channels: [],
        detail: 'Bali Satu Data mengirim payload tanpa kanal.',
      };
    }

    const channels = entries
      .map(mapToChannel)
      // Feed provinsi masih memuat entri lama yang menunjuk host Buleleng yang
      // sudah dinonaktifkan permanen; buang agar tidak tampil sebagai player mati.
      .filter((c) => !c.streaming_url.includes('shinobi.bulelengkab.go.id'));

    return { status: 'ok', channels };
  } catch (error) {
    console.error('[cctv] Gagal mengambil data Bali Satu Data:', error);
    return { ...classifyNetworkFailure(error), channels: [] };
  }
});

export async function getCCTVChannels(): Promise<CCTVChannel[]> {
  const { status, detail, channels } = await loadCCTVChannels();
  if (status !== 'ok') {
    throw new Error(detail ?? 'CCTV API request failed');
  }
  return channels;
}

const loadDenpasarCCTVChannels = cache(async (): Promise<SourceResult> => {
  try {
    const response = await fetch(DENPASAR_API_URL, {
      // Redirect ditangani sendiri supaya 308 ke halaman pemeliharaan bisa
      // dibedakan dari gangguan lain, bukan berakhir sebagai 403 samar.
      redirect: 'manual',
      next: { revalidate: CCTV_REVALIDATE_SECONDS },
      headers: {
        ...buildDenpasarHeaders({
          clientId: process.env.DENPASAR_CLIENT_ID,
          clientSecret: process.env.DENPASAR_CLIENT_SECRET,
        }),
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });

    const outcome = classifyDenpasarResponse(
      response.status,
      response.headers.get('location')
    );

    if (outcome.status !== 'ok') {
      console.warn(`[cctv] ATCS Denpasar ${outcome.status}: ${outcome.detail ?? '-'}`);
      return { status: outcome.status, channels: [], detail: outcome.detail };
    }

    const payload = (await response.json()) as DenpasarApiResponse;
    const channels = mapDenpasarDevices(payload);

    if (!channels.length) {
      return {
        status: 'unavailable',
        channels: [],
        detail: 'ATCS Denpasar membalas normal tetapi tanpa kanal kamera.',
      };
    }

    return { status: 'ok', channels };
  } catch (error) {
    console.error('[cctv] Gagal mengambil data ATCS Denpasar:', error);
    return { ...classifyNetworkFailure(error), channels: [] };
  }
});

const SOURCE_LABELS: Record<CCTVSourceHealth['id'], string> = {
  provinsi: 'Bali Satu Data (Provinsi)',
  denpasar: 'ATCS Denpasar',
};

function toSourceHealth(id: CCTVSourceHealth['id'], result: SourceResult): CCTVSourceHealth {
  return {
    id,
    label: SOURCE_LABELS[id],
    status: result.status,
    channelCount: result.channels.length,
    detail: result.detail,
  };
}

export async function getDenpasarCCTVs(): Promise<CCTVChannel[]> {
  const { channels } = await loadDenpasarCCTVChannels();
  return channels;
}

/**
 * Kondisi tiap sumber data, dipakai UI untuk memberi tahu pengguna saat kamera
 * sengaja disembunyikan. Aman dipanggil bersama `getAllCCTVChannels()` karena
 * setiap loader dibungkus `cache()`, jadi fetch tetap satu kali per render.
 */
export const getCCTVSourceHealth = cache(async (): Promise<CCTVSourceHealth[]> => {
  const [provinsi, denpasar] = await Promise.all([
    loadCCTVChannels(),
    loadDenpasarCCTVChannels(),
  ]);

  return [
    toSourceHealth('provinsi', provinsi),
    toSourceHealth('denpasar', denpasar),
  ];
});

export async function getAllCCTVChannels(): Promise<CCTVChannel[]> {
  const [provincial, denpasar] = await Promise.all([
    getCCTVChannels().catch(() => [] as CCTVChannel[]),
    getDenpasarCCTVs().catch(() => [] as CCTVChannel[]),
  ]);

  return [...provincial, ...denpasar];
}

export async function getCCTVByRegion(): Promise<Record<string, CCTVChannel[]>> {
  const channels = await getAllCCTVChannels();
  return channels.reduce<Record<string, CCTVChannel[]>>((acc, cam) => {
    if (!acc[cam.region]) acc[cam.region] = [];
    acc[cam.region].push(cam);
    return acc;
  }, {});
}

export async function getCCTVById(id: number): Promise<CCTVChannel | undefined> {
  const channels = await getAllCCTVChannels();
  return channels.find((c) => c.cctv_id === id);
}

export const CCTV_DATA_REVALIDATE_SECONDS = CCTV_REVALIDATE_SECONDS;
