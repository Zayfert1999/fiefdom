/** Граница доверия к IP, которую используют HTTP и Socket.IO за прокси Render. */
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllEnvs());

it.each([
  ['0', '203.0.113.10, 198.51.100.20', '192.0.2.1'],
  ['1', '203.0.113.10, 198.51.100.20', '198.51.100.20'],
  ['1', '2001:db8::1', '2001:db8::1'],
  ['1', 'invalid', '192.0.2.1'],
])('выбирает адрес при TRUST_PROXY=%s и цепочке %s', async (trust, forwarded, expected) => {
  vi.resetModules();
  vi.stubEnv('TRUST_PROXY', trust);
  const { getClientIp, ipGuard } = await import('../src/utils/ipGuard');
  try {
    expect(getClientIp('192.0.2.1', { 'x-forwarded-for': forwarded })).toBe(expected);
  } finally {
    ipGuard.dispose();
  }
});
