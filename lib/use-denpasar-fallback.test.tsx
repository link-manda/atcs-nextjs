import { renderHook, waitFor } from '@testing-library/react';
import {
  useDenpasarFallback,
  resetDenpasarFallbackCache,
} from './use-denpasar-fallback';
import type { CCTVChannel, CCTVSourceHealth } from '@/types/cctv';

const provincialCamera: CCTVChannel = {
  cctv_id: 1,
  ch_id: 'PROV-1',
  ch_name: 'CCTV Provinsi',
  lat: -8.4,
  lng: 115.1,
  streaming_url: '/api/proxy/hls?url=x',
  player_type: 'video',
  region: 'Badung',
};

const denpasarCamera: CCTVChannel = {
  cctv_id: 99910,
  ch_id: 'DPS-1-0',
  ch_name: 'SIMPANG GUNUNG AGUNG',
  lat: -8.65629,
  lng: 115.2221,
  streaming_url: 'https://atcs.denpasarkota.go.id/stream/A001/index.m3u8',
  player_type: 'video',
  region: 'Denpasar',
};

const okHealth: CCTVSourceHealth[] = [
  { id: 'denpasar', label: 'ATCS Denpasar', status: 'ok', channelCount: 1 },
];

const blockedHealth: CCTVSourceHealth[] = [
  {
    id: 'denpasar',
    label: 'ATCS Denpasar',
    status: 'blocked',
    channelCount: 0,
    detail: 'ATCS Denpasar menolak akses (HTTP 403).',
  },
];

const payload = {
  data: [
    {
      id_lokasi: 1,
      lat_lokasi: -8.65629,
      lon_lokasi: 115.2221,
      tb_device_lokasi: [
        {
          nama_alias: 'SIMPANG GUNUNG AGUNG',
          url_proxy_hls: 'https://atcs.denpasarkota.go.id/stream/A001/',
        },
      ],
    },
  ],
};

function mockJson(body: unknown, status = 200) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }) as unknown as typeof fetch;
}

describe('useDenpasarFallback', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    resetDenpasarFallbackCache();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('tidak memanggil jaringan saat server sudah berstatus ok', () => {
    const spy = jest.fn();
    global.fetch = spy as unknown as typeof fetch;

    const { result } = renderHook(() =>
      useDenpasarFallback([provincialCamera, denpasarCamera], okHealth)
    );

    expect(spy).not.toHaveBeenCalled();
    expect(result.current.channels).toHaveLength(2);
    expect(result.current.isFallbackActive).toBe(false);
  });

  it('menambahkan katalog dari browser saat server terblokir', async () => {
    mockJson(payload);

    const { result } = renderHook(() =>
      useDenpasarFallback([provincialCamera], blockedHealth)
    );

    await waitFor(() => expect(result.current.isFallbackActive).toBe(true));

    expect(result.current.channels).toHaveLength(2);
    expect(result.current.channels[1].ch_id).toBe('DPS-1-0');
    expect(result.current.health[0]).toMatchObject({ id: 'denpasar', status: 'ok' });
  });

  it('tidak menggandakan kanal yang sudah ada', async () => {
    mockJson(payload);

    const { result } = renderHook(() =>
      useDenpasarFallback([provincialCamera, denpasarCamera], blockedHealth)
    );

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());

    expect(result.current.channels).toHaveLength(2);
    expect(result.current.isFallbackActive).toBe(false);
  });

  it('membiarkan status asli bila browser juga gagal', async () => {
    mockJson({}, 403);

    const { result } = renderHook(() => useDenpasarFallback([], blockedHealth));

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());

    expect(result.current.isFallbackActive).toBe(false);
    expect(result.current.health[0].status).toBe('blocked');
    expect(result.current.channels).toHaveLength(0);
  });
});
