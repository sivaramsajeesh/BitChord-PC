import { expect, it, vi } from 'vitest';
import { CONNECT_DEFAULT_PORT } from '@bitchord/shared/connect';
import { linuxGateways } from './discovery';
import { ConnectManager } from './manager';

const fake = vi.hoisted(() => ({ browse: vi.fn(), greet: vi.fn() }));
vi.mock('electron', () => ({ app: { getVersion: () => 'test' }, powerMonitor: {}, safeStorage: {} }));
vi.mock('./discovery', async (original) => ({
  ...await original<typeof import('./discovery')>(),
  browse: fake.browse,
  gateways: async () => ['192.168.43.173'],
}));
vi.mock('./link', () => ({ greet: fake.greet, HandshakeError: class extends Error {} }));

it('reads non-.1 Linux hotspot routes without iproute2 and ignores non-default routes', () => {
  expect(linuxGateways([
    'wlan0 00000000 AD2BA8C0 0003 0 0 600 00000000',
    'wlan0 002BA8C0 00000000 0001 0 0 600 00FFFFFF',
    'tun0 00000000 0100000A 0000 0 0 0 00000000',
    'usb0 00000000 notvalid 0003 0 0 0 00000000',
  ].join('\n'), 'LE')).toEqual(['192.168.43.173']);
});

it('retries a hotspot search requested during an active scan and lists a late phone', async () => {
  const manager = new ConnectManager(vi.fn());
  fake.browse.mockResolvedValue([]);
  fake.greet.mockRejectedValueOnce(new Error('not ready')).mockResolvedValueOnce({
    hello: { id: 'android', name: 'Phone', platform: 'android', form: 'phone' }, socket: { close: vi.fn() },
  });
  manager.rescan();
  manager.rescan();
  manager.rescan();
  await vi.waitFor(() => expect(manager.snapshot().devices[0]?.id).toBe('android'));
  expect(fake.greet).toHaveBeenCalledTimes(2);
  expect(fake.greet).toHaveBeenCalledWith('192.168.43.173', CONNECT_DEFAULT_PORT, expect.anything(), expect.any(Number));
});
