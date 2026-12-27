import { isIsoCountryCode } from '@nodedr-restaurant/types';
import { PAYMENT_GATEWAYS, paymentGatewayProviders } from './payment-gateways';
import { getProvider, listProviders } from './registry';

const gateway = (key: string) => {
  const p = paymentGatewayProviders().find((g) => g.key === key);
  if (!p) throw new Error(`no gateway ${key}`);
  return p;
};
const ctx = (credentials: Record<string, string>) => ({
  restaurantId: 'r1',
  externalAccountId: null,
  credentials,
});
const answer = (status: number, body: unknown) =>
  jest.spyOn(global, 'fetch').mockResolvedValue(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
    }),
  );

afterEach(() => jest.restoreAllMocks());

describe('payment gateway catalogue', () => {
  it('has unique keys and is registered in the hub', () => {
    const keys = listProviders().map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(getProvider('stripe')?.category).toBe('PAYMENT');
  });

  it.each(PAYMENT_GATEWAYS.map((g) => [g.key, g] as const))(
    '%s is described correctly',
    (_key, g) => {
      expect(g.fields.some((f) => f.secret)).toBe(true);
      expect(g.dashboardUrl).toMatch(/^https:\/\//);
      for (const c of g.countries ?? []) expect(isIsoCountryCode(c)).toBe(true);
      expect(new Set(g.countries).size).toBe(g.countries?.length ?? 0);
      for (const f of g.fields) {
        if (f.pattern) expect(() => new RegExp(f.pattern!)).not.toThrow();
      }
      for (const mode of ['test', 'live']) {
        const creds = Object.fromEntries(
          g.fields.map((f) => [f.key, f.options ? f.options[0].value : 'x1']),
        );
        const { url } = g.request({ ...creds, mode });
        expect(new URL(url).protocol).toBe('https:');
      }
    },
  );

  it('declares no order or webhook capability', () => {
    for (const p of paymentGatewayProviders()) {
      expect(Object.values(p.capabilities)).not.toContain(true);
    }
  });
});

describe('checking keys', () => {
  it('reports connected only when the gateway accepts the keys', async () => {
    const fetchMock = answer(200, { object: 'balance' });
    const r = await gateway('stripe').testConnection(
      ctx({ secretKey: 'sk_test_abc' }),
    );
    expect(r).toMatchObject({ ok: true, status: 'CONNECTED' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.stripe.com/v1/balance');
    expect(init).toMatchObject({
      redirect: 'manual',
      headers: { authorization: 'Bearer sk_test_abc' },
    });
  });

  it('reports refused keys without repeating them', async () => {
    answer(401, { error: { message: 'Invalid API Key: sk_test_abc' } });
    const r = await gateway('stripe').testConnection(
      ctx({ secretKey: 'sk_test_abc' }),
    );
    expect(r).toMatchObject({ ok: false, status: 'AUTH_EXPIRED' });
    expect(r.message).not.toContain('sk_test_abc');
  });

  it.each([
    [302, ''],
    [200, '<html>sign in</html>'],
    [403, { error: 'forbidden' }],
    [500, { error: 'down' }],
  ])('does not claim success for a %s answer', async (status, body) => {
    answer(status, body);
    const r = await gateway('stripe').testConnection(
      ctx({ secretKey: 'sk_test_abc' }),
    );
    expect(r).toMatchObject({ ok: false, status: 'SYNC_ERROR' });
  });

  it('explains a network failure without leaking the error', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('sk_test_abc'));
    const r = await gateway('stripe').testConnection(
      ctx({ secretKey: 'sk_test_abc' }),
    );
    expect(r.status).toBe('SYNC_ERROR');
    expect(r.message).not.toContain('sk_test_abc');
  });

  it('counts "no such payment" as accepted only in the gateway\'s own words', async () => {
    const creds = ctx({ mode: 'test', appId: 'a', secretKey: 'b' });
    answer(404, { code: 'order_not_found' });
    expect((await gateway('cashfree').testConnection(creds)).ok).toBe(true);
    answer(404, { message: 'no route' });
    expect((await gateway('cashfree').testConnection(creds)).ok).toBe(false);
  });

  it('reads Authorize.net and bKash refusals, which arrive as 200', async () => {
    answer(200, '\uFEFF{"messages":{"resultCode":"Error"}}');
    expect(
      await gateway('authorizenet').testConnection(
        ctx({ mode: 'test', loginId: 'a', transactionKey: 'b' }),
      ),
    ).toMatchObject({ status: 'AUTH_EXPIRED' });
    answer(200, '\uFEFF{"messages":{"resultCode":"Ok"}}');
    expect(
      await gateway('authorizenet').testConnection(
        ctx({ mode: 'test', loginId: 'a', transactionKey: 'b' }),
      ),
    ).toMatchObject({ status: 'CONNECTED' });
    answer(200, '{"statusCode":"9999","statusMessage":"Invalid\n"}');
    expect(
      await gateway('bkash').testConnection(
        ctx({
          mode: 'test',
          username: 'a',
          password: 'b',
          appKey: 'c',
          appSecret: 'd',
        }),
      ),
    ).toMatchObject({ status: 'AUTH_EXPIRED' });
  });

  it('tells test keys from live keys', () => {
    expect(gateway('stripe').modeOf({ secretKey: 'rk_live_1' })).toBe('live');
    expect(gateway('flutterwave').modeOf({ secretKey: 'FLWSECK_TEST-1' })).toBe(
      'test',
    );
    expect(gateway('xendit').modeOf({ secretKey: 'xnd_development_1' })).toBe(
      'test',
    );
    expect(gateway('omise').modeOf({ secretKey: 'skey_1' })).toBe('live');
    expect(gateway('paypal').modeOf({ mode: 'live' })).toBe('live');
    expect(gateway('sumup').modeOf({ apiKey: 'x' })).toBeNull();
  });

  it('keeps the Adyen live prefix from changing the host', () => {
    const adyen = gateway('adyen');
    const prefix = adyen.credentialFields.find((f) => f.key === 'livePrefix')!;
    const re = new RegExp(prefix.pattern!);
    expect(re.test('1797a841fbb37ca7-AdyenDemo')).toBe(true);
    for (const bad of ['evil.com/', 'evil.com#', 'a@evil', 'a b', '-a']) {
      expect(re.test(bad)).toBe(false);
    }
    expect(adyen.validate({ mode: 'live' })).toMatch(/Live URL prefix/);
    expect(adyen.validate({ mode: 'test' })).toBeNull();
  });
});
