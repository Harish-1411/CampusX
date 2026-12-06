import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/db', async (orig) => ({ ...(await orig<typeof import('../src/config/db')>()), isDatabaseReady: () => false }));

describe('operational status without a database', () => {
  it('reports "down" instead of pretending everything is fine, and still leaks nothing', async () => {
    const { operationalStatus } = await import('../src/modules/ops/ops.service');
    const s = await operationalStatus();
    expect(s.status).toBe('down');
    expect(s.checks.find((c) => c.name === 'Database connection')).toMatchObject({ status: 'down', detail: 'Not connected' });
    expect(JSON.stringify(s)).not.toMatch(/mongodb:|stack|secret/i);
  });
});
