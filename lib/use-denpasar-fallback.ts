'use client';

import { useEffect, useMemo, useState } from 'react';
import type { CCTVChannel, CCTVSourceHealth } from '@/types/cctv';
import {
  DENPASAR_API_URL,
  buildDenpasarHeaders,
  mapDenpasarDevices,
  type DenpasarApiResponse,
} from '@/lib/denpasar-catalog';

const CACHE_TTL_MS = 5 * 60 * 1000;

let catalogCache: { at: number; channels: CCTVChannel[] } | null = null;
let inFlight: Promise<CCTVChannel[]> | null = null;

/** Hanya dipakai pengujian untuk mengosongkan cache antar-kasus. */
export function resetDenpasarFallbackCache(): void {
  catalogCache = null;
  inFlight = null;
}

/**
 * Mengambil katalog kamera ATCS Denpasar langsung dari browser pengunjung.
 *
 * Server Vercel berjalan di region Amerika, sedangkan ATCS Denpasar hanya
 * melayani IP Indonesia — server selalu menerima 403. Browser pengunjung
 * berada di jaringan yang benar, jadi katalog diambil dari sisi klien.
 * Video memang sudah sejak awal diambil browser, jadi jalur ini konsisten.
 */
async function loadCatalog(): Promise<CCTVChannel[]> {
  if (catalogCache && Date.now() - catalogCache.at < CACHE_TTL_MS) {
    return catalogCache.channels;
  }
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const response = await fetch(DENPASAR_API_URL, {
      headers: buildDenpasarHeaders({
        clientId: process.env.NEXT_PUBLIC_DENPASAR_CLIENT_ID,
        clientSecret: process.env.NEXT_PUBLIC_DENPASAR_CLIENT_SECRET,
      }),
      cache: 'no-store',
    });

    if (!response.ok) {
      throw new Error(`ATCS Denpasar membalas HTTP ${response.status}`);
    }

    const payload = (await response.json()) as DenpasarApiResponse;
    const channels = mapDenpasarDevices(payload);

    if (!channels.length) {
      throw new Error('ATCS Denpasar mengirim payload tanpa kanal');
    }

    catalogCache = { at: Date.now(), channels };
    return channels;
  })().finally(() => {
    inFlight = null;
  });

  return inFlight;
}

export interface DenpasarFallback {
  channels: CCTVChannel[];
  health: CCTVSourceHealth[];
  isFallbackActive: boolean;
}

/**
 * Hanya aktif ketika sumber Denpasar tidak berstatus `ok` menurut server.
 * Bila browser juga gagal (mis. pengunjung di luar Indonesia), status asli
 * dibiarkan apa adanya sehingga banner tetap jujur.
 */
export function useDenpasarFallback(
  initialChannels: CCTVChannel[],
  initialHealth: CCTVSourceHealth[]
): DenpasarFallback {
  const needsFallback = initialHealth.some(
    (source) => source.id === 'denpasar' && source.status !== 'ok'
  );
  const [extra, setExtra] = useState<CCTVChannel[]>([]);

  useEffect(() => {
    if (!needsFallback) return;

    let cancelled = false;
    loadCatalog()
      .then((channels) => {
        if (!cancelled) setExtra(channels);
      })
      .catch((error) => {
        console.warn('[cctv] Fallback katalog Denpasar di browser gagal:', error);
      });

    return () => {
      cancelled = true;
    };
  }, [needsFallback]);

  const merged = useMemo(() => {
    if (!extra.length) return { channels: initialChannels, added: 0 };

    // Server bisa saja masih mengirim sebagian kanal Denpasar; jangan gandakan.
    const seen = new Set(initialChannels.map((channel) => channel.cctv_id));
    const unique = extra.filter((channel) => !seen.has(channel.cctv_id));

    return unique.length
      ? { channels: [...initialChannels, ...unique], added: unique.length }
      : { channels: initialChannels, added: 0 };
  }, [initialChannels, extra]);

  const health = useMemo(() => {
    if (!merged.added) return initialHealth;
    return initialHealth.map((source) =>
      source.id === 'denpasar'
        ? {
            ...source,
            status: 'ok' as const,
            channelCount: merged.added,
            detail: undefined,
          }
        : source
    );
  }, [initialHealth, merged.added]);

  return {
    channels: merged.channels,
    health,
    isFallbackActive: merged.added > 0,
  };
}
