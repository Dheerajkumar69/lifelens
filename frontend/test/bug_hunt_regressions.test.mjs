import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { extractAmount } from '../src/services/smsParserService.ts';
import { parseCsvStatementText } from '../src/services/statementParserService.ts';
import {
  clearSession,
  getAccessToken,
  refreshAccessToken,
  setAccessToken,
  setRefreshToken,
} from '../src/api/client.ts';

describe('Bug Hunt Regressions (Part 5)', () => {
  it('SMS parser classifies S$ as SGD rather than USD', () => {
    const parsed = extractAmount('Your card ending 1234 was debited S$ 18.50 at GRAB SINGAPORE on 10/12/2026');
    assert.ok(parsed);
    assert.equal(parsed.currency, 'SGD');
    assert.equal(parsed.amount, 18.5);
  });

  it('CSV statement parser rejects invalid calendar date 31/02/2026 instead of rolling over', () => {
    const csv = [
      'Date,Description,Withdrawal',
      '31/02/2026,SWIGGY ORDER,250.00',
      '15/02/2026,ZOMATO ORDER,300.00',
    ].join('\n');
    const rows = parseCsvStatementText(csv);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].amount, 300);
  });

  it('clearSession prevents an in-flight refreshAccessToken from resurrecting tokens', async () => {
    const originalFetch = globalThis.fetch;
    try {
      await setAccessToken('old-access');
      await setRefreshToken('old-refresh');

      let resolveFetch;
      globalThis.fetch = () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        });

      const refreshPromise = refreshAccessToken();
      await clearSession();

      resolveFetch({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'resurrected-access',
          refresh_token: 'resurrected-refresh',
          user_id: 'user-1',
        }),
      });

      const result = await refreshPromise;
      assert.equal(result, null);
      assert.equal(getAccessToken(), null);
    } finally {
      globalThis.fetch = originalFetch;
      await clearSession();
    }
  });
});
