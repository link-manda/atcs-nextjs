import {
  buildDenpasarHeaders,
  mapDenpasarDevices,
  DEFAULT_DENPASAR_CLIENT_ID,
  DEFAULT_DENPASAR_CLIENT_SECRET,
} from './denpasar-catalog';
import type { DenpasarApiResponse } from './denpasar-catalog';

describe('mapDenpasarDevices', () => {
  const payload: DenpasarApiResponse = {
    data: [
      {
        id_lokasi: 1,
        lat_lokasi: '-8.65629',
        lon_lokasi: 115.2221,
        tb_device_lokasi: [
          {
            nama: 'GUNUNG AGUNG',
            nama_alias: 'SIMPANG GUNUNG AGUNG',
            url_proxy_hls: 'https://atcs.denpasarkota.go.id/stream/A001GUNUNGAGUNGPTZ/',
          },
          {
            nama: 'GUNUNG AGUNG 2',
            url_proxy_hls: 'https://atcs.denpasarkota.go.id/stream/A002/',
          },
        ],
      },
    ],
  };

  it('memetakan lokasi dan kameranya menjadi kanal CCTV', () => {
    const channels = mapDenpasarDevices(payload);

    expect(channels).toHaveLength(2);
    expect(channels[0]).toMatchObject({
      ch_id: 'DPS-1-0',
      ch_name: 'SIMPANG GUNUNG AGUNG',
      lat: -8.65629,
      lng: 115.2221,
      region: 'Denpasar',
      player_type: 'video',
    });
    expect(channels[0].streaming_url).toBe(
      'https://atcs.denpasarkota.go.id/stream/A001GUNUNGAGUNGPTZ/index.m3u8'
    );
    expect(channels[1].ch_name).toBe('GUNUNG AGUNG 2');
  });

  it('memberi cctv_id unik per kamera', () => {
    const ids = mapDenpasarDevices(payload).map((c) => c.cctv_id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('melewati kamera tanpa url_proxy_hls', () => {
    const channels = mapDenpasarDevices({
      data: [
        {
          id_lokasi: 7,
          tb_device_lokasi: [{ nama: 'TANPA URL' }, { nama: 'ADA', url_proxy_hls: 'https://x/stream/A/' }],
        },
      ],
    });

    expect(channels).toHaveLength(1);
    expect(channels[0].ch_name).toBe('ADA');
  });

  it('memakai koordinat null bila data tidak valid', () => {
    const channels = mapDenpasarDevices({
      data: [{ id_lokasi: 2, lat_lokasi: null, lon_lokasi: 'abc', tb_device_lokasi: [{ url_proxy_hls: 'https://x/a/' }] }],
    });

    expect(channels[0].lat).toBeNull();
    expect(channels[0].lng).toBeNull();
  });

  it('aman untuk payload kosong atau rusak', () => {
    expect(mapDenpasarDevices(null)).toEqual([]);
    expect(mapDenpasarDevices(undefined)).toEqual([]);
    expect(mapDenpasarDevices({})).toEqual([]);
    expect(mapDenpasarDevices({ data: [] })).toEqual([]);
  });
});

describe('buildDenpasarHeaders', () => {
  it('memakai kredensial bawaan bila tidak diberikan', () => {
    expect(buildDenpasarHeaders({})).toMatchObject({
      'x-client-id': DEFAULT_DENPASAR_CLIENT_ID,
      'x-client-secret': DEFAULT_DENPASAR_CLIENT_SECRET,
      Accept: 'application/json',
    });
  });

  it('mengutamakan kredensial yang diberikan', () => {
    expect(
      buildDenpasarHeaders({ clientId: 'abc', clientSecret: 'def' })
    ).toMatchObject({
      'x-client-id': 'abc',
      'x-client-secret': 'def',
    });
  });
});
