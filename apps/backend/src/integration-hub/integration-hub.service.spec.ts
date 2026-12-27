import type { PrismaService } from '../prisma/prisma.service';
import { IntegrationHubService } from './integration-hub.service';

const SECRET = 'sk_test_do_not_return_me';

function setup() {
  let row: Record<string, unknown> | null = null;
  const save = ({ data }: { data: Record<string, unknown> }) => {
    row = { id: 'c1', enabled: true, ...row, ...data };
    return Promise.resolve(row);
  };
  const prisma = {
    integrationConnection: {
      findUnique: () => Promise.resolve(row),
      findMany: () => Promise.resolve(row ? [row] : []),
      create: save,
      update: save,
    },
    integrationLog: { create: () => Promise.resolve({}) },
  } as unknown as PrismaService;
  return { hub: new IntegrationHubService(prisma), row: () => row };
}

describe('IntegrationHubService payment gateways', () => {
  const before = process.env.INTEGRATION_SECRET_KEY;
  beforeAll(() => {
    process.env.INTEGRATION_SECRET_KEY = 'a-test-only-key-of-enough-length';
  });
  afterAll(() => {
    if (before === undefined) delete process.env.INTEGRATION_SECRET_KEY;
    else process.env.INTEGRATION_SECRET_KEY = before;
  });
  afterEach(() => jest.restoreAllMocks());

  it('stores the secret encrypted and never returns it', async () => {
    const { hub, row } = setup();
    const saved = await hub.connect('r1', 'u1', 'stripe', {
      credentials: { secretKey: SECRET },
    });
    expect(saved).toMatchObject({
      status: 'PENDING_CONFIGURATION',
      credentialsSet: { secretKey: true },
      values: {},
      mode: 'test',
    });
    expect(JSON.stringify(await hub.list('r1'))).not.toContain(SECRET);
    expect(JSON.stringify(row())).not.toContain(SECRET);
  });

  it('returns ordinary fields and keeps the secret when it is left out', async () => {
    const { hub } = setup();
    await hub.connect('r1', 'u1', 'paypal', {
      credentials: { mode: 'test', clientId: 'id1', clientSecret: SECRET },
    });
    const changed = await hub.connect('r1', 'u1', 'paypal', {
      credentials: { mode: 'live', clientId: 'id2' },
    });
    expect(changed).toMatchObject({
      credentialsSet: { clientSecret: true },
      values: { mode: 'live', clientId: 'id2' },
      mode: 'live',
    });
    expect(JSON.stringify(changed)).not.toContain(SECRET);

    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('{"access_token":"t"}'));
    const result = await hub.test('r1', 'paypal');
    expect(result).toMatchObject({
      ok: true,
      connection: { status: 'CONNECTED' },
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://api-m.paypal.com/v1/oauth2/token',
    );
  });

  it.each([
    ['a publishable key', 'stripe', { secretKey: 'pk_test_1' }, /Secret key/],
    [
      'an unknown region',
      'paymob',
      { region: 'evil.com/', apiKey: 'k' },
      /Account country/,
    ],
    ['a missing field', 'paypal', { mode: 'test' }, /Client ID/],
    [
      'a live Adyen account without its prefix',
      'adyen',
      { mode: 'live', merchantAccount: 'm', apiKey: 'k' },
      /Live URL prefix/,
    ],
  ])('refuses %s', async (_what, provider, credentials, message) => {
    const { hub, row } = setup();
    await expect(
      hub.connect('r1', 'u1', provider, { credentials }),
    ).rejects.toThrow(message);
    expect(row()).toBeNull();
  });
});
