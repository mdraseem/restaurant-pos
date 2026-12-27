// The payment gateways a restaurant can connect. Each entry is data plus one
// read-only call that proves the keys work; adding a gateway means adding an
// entry here. How each one answers a wrong key was checked on 2026-12-27.
import type { CredentialField } from './provider';
import {
  PaymentGatewayProvider,
  type GatewayReply,
  type GatewaySpec,
} from './payment-gateway.provider';

const secret = (
  key: string,
  label: string,
  extra: Partial<CredentialField> = {},
): CredentialField => ({ key, label, secret: true, required: true, ...extra });
const text = (
  key: string,
  label: string,
  extra: Partial<CredentialField> = {},
): CredentialField => ({ key, label, secret: false, required: true, ...extra });

const MODE = text('mode', 'Account', {
  options: [
    { value: 'test', label: 'Test (sandbox)' },
    { value: 'live', label: 'Live' },
  ],
});
const skKey = (name: string) =>
  secret('secretKey', 'Secret key', {
    pattern: '^sk_(test|live)_',
    help: `Starts with sk_test_ or sk_live_. ${name}'s publishable key will not work here.`,
  });

const basic = (user: string, password = '') => ({
  authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`,
});
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const JSON_TYPE = { 'content-type': 'application/json' };
const FORM_TYPE = { 'content-type': 'application/x-www-form-urlencoded' };

const statusIn =
  (...codes: number[]) =>
  (r: GatewayReply) =>
    codes.includes(r.status);
const field = (r: GatewayReply, key: string): unknown =>
  r.body && !Array.isArray(r.body) ? r.body[key] : undefined;
const hasToken = (key: string) => (r: GatewayReply) =>
  r.status >= 200 && r.status < 300 && !!field(r, key);

// Some gateways have no "who am I" call. Looking up a payment that cannot
// exist answers "not found" to valid keys and "unauthorised" to wrong ones.
const NO_SUCH_PAYMENT = 'kitchnlive-key-check';

const EEA =
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IS IE IT LV LI LT LU MT NL NO PL PT RO SK SI ES SE';
const list = (codes: string) => codes.split(' ');

export const PAYMENT_GATEWAYS: GatewaySpec[] = [
  {
    key: 'stripe',
    name: 'Stripe',
    methods: 'Cards, Apple Pay, Google Pay and local methods',
    countries: list(
      'AU AT BE BG BR CA HR CY CZ DK EE FI FR DE GI GR HK HU IN IE IT JP LV LI LT LU MY MT MX NL NZ NO PL PT RO SG SK SI ES SE CH TH AE GB US',
    ),
    dashboardUrl: 'https://dashboard.stripe.com/apikeys',
    fields: [
      secret('secretKey', 'Secret key', {
        pattern: '^(sk|rk)_(test|live)_',
        help: 'Starts with sk_ or rk_. The publishable key (pk_) will not work here. A restricted key needs read access to Balance.',
      }),
    ],
    modeInKey: true,
    request: (c) => ({
      url: 'https://api.stripe.com/v1/balance',
      headers: bearer(c.secretKey),
    }),
  },
  {
    key: 'paypal',
    name: 'PayPal',
    methods: 'PayPal balance, cards and Pay Later',
    countries: null,
    dashboardUrl: 'https://developer.paypal.com/dashboard/applications',
    fields: [
      MODE,
      text('clientId', 'Client ID'),
      secret('clientSecret', 'Client secret'),
    ],
    request: (c) => ({
      url: `https://api-m.${c.mode === 'live' ? '' : 'sandbox.'}paypal.com/v1/oauth2/token`,
      method: 'POST',
      headers: { ...FORM_TYPE, ...basic(c.clientId, c.clientSecret) },
      body: 'grant_type=client_credentials',
    }),
    accepted: hasToken('access_token'),
  },
  {
    key: 'square',
    name: 'Square',
    methods: 'Cards, Apple Pay, Google Pay and Square terminals',
    countries: list('AU CA FR IE JP ES GB US'),
    dashboardUrl: 'https://developer.squareup.com/apps',
    fields: [MODE, secret('accessToken', 'Access token')],
    request: (c) => ({
      url: `https://connect.${c.mode === 'live' ? 'squareup' : 'squareupsandbox'}.com/v2/locations`,
      headers: bearer(c.accessToken),
    }),
  },
  {
    key: 'adyen',
    name: 'Adyen',
    methods: 'Cards, wallets, Alipay, WeChat Pay and local methods',
    countries: list(`${EEA} AU BR CA HK JP MY MX NZ SG CH AE GB US`),
    dashboardUrl: 'https://ca-live.adyen.com',
    fields: [
      MODE,
      text('merchantAccount', 'Merchant account'),
      secret('apiKey', 'API key'),
      text('livePrefix', 'Live URL prefix', {
        required: false,
        // Becomes part of a host name, so nothing but a plain label is allowed.
        pattern: '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$',
        help: 'Needed for live accounts only. Find it in Customer Area under Developers, API URLs.',
      }),
    ],
    validate: (c) =>
      c.mode === 'live' && !c.livePrefix
        ? 'Enter the Live URL prefix for a live Adyen account'
        : null,
    request: (c) => ({
      url:
        c.mode === 'live'
          ? `https://${c.livePrefix}-checkout-live.adyenpayments.com/checkout/v71/paymentMethods`
          : 'https://checkout-test.adyen.com/v71/paymentMethods',
      method: 'POST',
      headers: { ...JSON_TYPE, 'x-api-key': c.apiKey },
      body: JSON.stringify({ merchantAccount: c.merchantAccount }),
    }),
  },
  {
    key: 'sumup',
    name: 'SumUp',
    methods: 'Cards, Apple Pay, Google Pay and SumUp readers',
    countries: list(
      'AT AU BE BG BR CH CL CO CY CZ DE DK EE ES FI FR GB GR HR HU IE IT LT LU LV MT NL NO PE PL PT RO SE SI SK US',
    ),
    dashboardUrl: 'https://me.sumup.com/settings/api-keys',
    fields: [secret('apiKey', 'API key')],
    request: (c) => ({
      url: 'https://api.sumup.com/v0.1/memberships',
      headers: bearer(c.apiKey),
    }),
  },
  {
    key: 'authorizenet',
    name: 'Authorize.net',
    methods: 'Cards and eChecks',
    countries: list('US CA'),
    dashboardUrl: 'https://account.authorize.net',
    fields: [
      MODE,
      text('loginId', 'API login ID'),
      secret('transactionKey', 'Transaction key'),
    ],
    request: (c) => ({
      url: `https://${c.mode === 'live' ? 'api' : 'apitest'}.authorize.net/xml/v1/request.api`,
      method: 'POST',
      headers: JSON_TYPE,
      body: JSON.stringify({
        authenticateTestRequest: {
          merchantAuthentication: {
            name: c.loginId,
            transactionKey: c.transactionKey,
          },
        },
      }),
    }),
    accepted: (r) => resultCode(r) === 'Ok',
    rejected: (r) => resultCode(r) === 'Error',
  },
  {
    key: 'windcave',
    name: 'Windcave',
    methods: 'Cards, Apple Pay, Google Pay and terminals',
    countries: list('NZ AU'),
    dashboardUrl: 'https://www.windcave.com/support',
    fields: [
      MODE,
      text('username', 'REST API username'),
      secret('apiKey', 'REST API key'),
    ],
    request: (c) => ({
      url: `https://${c.mode === 'live' ? 'sec' : 'uat'}.windcave.com/api/v1/sessions/${NO_SUCH_PAYMENT}`,
      headers: basic(c.username, c.apiKey),
    }),
    accepted: (r) => r.status === 404 && !!field(r, 'requestId'),
    rejected: statusIn(401, 403),
  },
  {
    key: 'razorpay',
    name: 'Razorpay',
    methods: 'UPI, cards, netbanking and wallets',
    countries: list('IN MY'),
    dashboardUrl:
      'https://dashboard.razorpay.com/app/website-app-settings/api-keys',
    fields: [
      text('keyId', 'Key ID', {
        pattern: '^rzp_(test|live)_',
        help: 'Starts with rzp_test_ or rzp_live_.',
      }),
      secret('keySecret', 'Key secret'),
    ],
    modeInKey: true,
    request: (c) => ({
      url: 'https://api.razorpay.com/v1/payments?count=1',
      headers: basic(c.keyId, c.keySecret),
    }),
  },
  {
    key: 'phonepe',
    name: 'PhonePe',
    methods: 'UPI, cards and netbanking',
    countries: ['IN'],
    dashboardUrl: 'https://business.phonepe.com',
    fields: [
      MODE,
      text('clientId', 'Client ID'),
      text('clientVersion', 'Client version', { pattern: '^\\d+$' }),
      secret('clientSecret', 'Client secret'),
    ],
    request: (c) => ({
      url:
        c.mode === 'live'
          ? 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token'
          : 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token',
      method: 'POST',
      headers: FORM_TYPE,
      body: new URLSearchParams({
        client_id: c.clientId,
        client_version: c.clientVersion,
        client_secret: c.clientSecret,
        grant_type: 'client_credentials',
      }).toString(),
    }),
    accepted: hasToken('access_token'),
    rejected: (r) =>
      r.status === 400 ||
      r.status === 401 ||
      field(r, 'code') === 'CLIENT_NOT_FOUND',
  },
  {
    key: 'cashfree',
    name: 'Cashfree Payments',
    methods: 'UPI, cards, netbanking and wallets',
    countries: ['IN'],
    dashboardUrl: 'https://merchant.cashfree.com',
    fields: [
      MODE,
      text('appId', 'App ID (client ID)'),
      secret('secretKey', 'Secret key'),
    ],
    request: (c) => ({
      url: `https://${c.mode === 'live' ? 'api' : 'sandbox'}.cashfree.com/pg/orders/${NO_SUCH_PAYMENT}`,
      headers: {
        'x-client-id': c.appId,
        'x-client-secret': c.secretKey,
        'x-api-version': '2023-08-01',
      },
    }),
    accepted: (r) => r.status === 404 && field(r, 'code') === 'order_not_found',
  },
  {
    key: 'bkash',
    name: 'bKash',
    methods: 'bKash mobile wallet',
    countries: ['BD'],
    dashboardUrl: 'https://developer.bka.sh',
    fields: [
      MODE,
      text('username', 'Username'),
      secret('password', 'API password'),
      text('appKey', 'App key'),
      secret('appSecret', 'App secret'),
    ],
    request: (c) => ({
      url: `https://tokenized.${c.mode === 'live' ? 'pay' : 'sandbox'}.bka.sh/v1.2.0-beta/tokenized/checkout/token/grant`,
      method: 'POST',
      headers: { ...JSON_TYPE, username: c.username, password: c.password },
      body: JSON.stringify({ app_key: c.appKey, app_secret: c.appSecret }),
    }),
    accepted: hasToken('id_token'),
    rejected: (r) => r.status === 401 || field(r, 'statusCode') === '9999',
  },
  {
    key: 'mollie',
    name: 'Mollie',
    methods: 'Cards, iDEAL, Bancontact, SEPA and wallets',
    countries: list(`${EEA} CH GB`),
    dashboardUrl: 'https://my.mollie.com/dashboard/developers/api-keys',
    fields: [
      secret('apiKey', 'API key', {
        pattern: '^(test|live)_',
        help: 'Starts with test_ or live_.',
      }),
    ],
    modeInKey: true,
    request: (c) => ({
      url: 'https://api.mollie.com/v2/methods',
      headers: bearer(c.apiKey),
    }),
  },
  {
    key: 'przelewy24',
    name: 'Przelewy24',
    methods: 'BLIK, bank transfers and cards',
    countries: ['PL'],
    dashboardUrl: 'https://panel.przelewy24.pl',
    fields: [
      MODE,
      text('posId', 'Shop (POS) ID', { pattern: '^\\d+$' }),
      secret('apiKey', 'API (reports) key'),
    ],
    request: (c) => ({
      url: `https://${c.mode === 'live' ? 'secure' : 'sandbox'}.przelewy24.pl/api/v1/testAccess`,
      headers: basic(c.posId, c.apiKey),
    }),
  },
  {
    key: 'vipps',
    name: 'Vipps MobilePay',
    methods: 'Vipps and MobilePay wallets',
    countries: list('NO DK FI SE'),
    dashboardUrl: 'https://portal.vippsmobilepay.com',
    fields: [
      MODE,
      text('merchantSerialNumber', 'Merchant serial number', {
        pattern: '^\\d+$',
      }),
      text('clientId', 'Client ID'),
      secret('clientSecret', 'Client secret'),
      secret('subscriptionKey', 'Subscription key'),
    ],
    request: (c) => ({
      url: `https://${c.mode === 'live' ? 'api' : 'apitest'}.vipps.no/accesstoken/get`,
      method: 'POST',
      headers: {
        client_id: c.clientId,
        client_secret: c.clientSecret,
        'Ocp-Apim-Subscription-Key': c.subscriptionKey,
        'Merchant-Serial-Number': c.merchantSerialNumber,
      },
    }),
    accepted: hasToken('access_token'),
    rejected: statusIn(400, 401),
  },
  {
    key: 'paymob',
    name: 'Paymob',
    methods: 'Cards, wallets, mada and instalments',
    countries: list('EG SA AE'),
    dashboardUrl: 'https://accept.paymob.com/portal2/en/login',
    fields: [
      text('region', 'Account country', {
        options: [
          { value: 'accept', label: 'Egypt' },
          { value: 'ksa', label: 'Saudi Arabia' },
          { value: 'uae', label: 'United Arab Emirates' },
        ],
      }),
      secret('apiKey', 'API key'),
    ],
    request: (c) => ({
      url: `https://${c.region}.paymob.com/api/auth/tokens`,
      method: 'POST',
      headers: JSON_TYPE,
      body: JSON.stringify({ api_key: c.apiKey }),
    }),
    accepted: hasToken('token'),
    rejected: statusIn(401, 403),
  },
  {
    key: 'moyasar',
    name: 'Moyasar',
    methods: 'mada, cards, Apple Pay and STC Pay',
    countries: ['SA'],
    dashboardUrl: 'https://dashboard.moyasar.com',
    fields: [skKey('Moyasar')],
    modeInKey: true,
    request: (c) => ({
      url: 'https://api.moyasar.com/v1/payments',
      headers: basic(c.secretKey),
    }),
  },
  {
    key: 'paystack',
    name: 'Paystack',
    methods: 'Cards, bank transfer, USSD and mobile money',
    countries: list('NG GH ZA KE CI'),
    dashboardUrl: 'https://dashboard.paystack.com/#/settings/developers',
    fields: [skKey('Paystack')],
    modeInKey: true,
    request: (c) => ({
      url: 'https://api.paystack.co/balance',
      headers: bearer(c.secretKey),
    }),
  },
  {
    key: 'flutterwave',
    name: 'Flutterwave',
    methods: 'Cards, bank transfer and mobile money',
    countries: list('NG GH KE UG TZ RW ZA ZM CM CI SN MW'),
    dashboardUrl: 'https://app.flutterwave.com/dashboard/settings/apis',
    fields: [
      secret('secretKey', 'Secret key', {
        pattern: '^FLWSECK(_TEST)?-',
        help: 'The v3 key, starting with FLWSECK.',
      }),
    ],
    modeInKey: true,
    request: (c) => ({
      url: 'https://api.flutterwave.com/v3/balances',
      headers: bearer(c.secretKey),
    }),
  },
  {
    key: 'mpesa',
    name: 'M-Pesa (Daraja)',
    methods: 'M-Pesa mobile money',
    countries: ['KE'],
    dashboardUrl: 'https://developer.safaricom.co.ke',
    fields: [
      MODE,
      text('shortcode', 'Till or paybill number', { pattern: '^\\d+$' }),
      text('consumerKey', 'Consumer key'),
      secret('consumerSecret', 'Consumer secret'),
      secret('passkey', 'Passkey', {
        help: 'Saved with your keys. The check cannot confirm it.',
      }),
    ],
    request: (c) => ({
      url: `https://${c.mode === 'live' ? 'api' : 'sandbox'}.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials`,
      headers: basic(c.consumerKey, c.consumerSecret),
    }),
    accepted: hasToken('access_token'),
    rejected: statusIn(400, 401),
  },
  {
    key: 'yoco',
    name: 'Yoco',
    methods: 'Cards and instant EFT',
    countries: ['ZA'],
    dashboardUrl: 'https://app.yoco.com',
    fields: [skKey('Yoco')],
    modeInKey: true,
    request: (c) => ({
      url: 'https://payments.yoco.com/api/webhooks',
      headers: bearer(c.secretKey),
    }),
  },
  {
    key: 'mercadopago',
    name: 'Mercado Pago',
    methods: 'Cards, Pix, OXXO, PSE and wallet',
    countries: list('AR BR CL CO MX PE UY'),
    dashboardUrl: 'https://www.mercadopago.com/developers/panel/app',
    fields: [secret('accessToken', 'Access token')],
    request: (c) => ({
      url: 'https://api.mercadopago.com/users/me',
      headers: bearer(c.accessToken),
    }),
    rejected: statusIn(401, 403),
  },
  {
    key: 'xendit',
    name: 'Xendit',
    methods: 'Cards, e-wallets, QRIS and bank transfer',
    countries: list('ID PH MY TH VN SG'),
    dashboardUrl: 'https://dashboard.xendit.co/settings/developers#api-keys',
    fields: [
      secret('secretKey', 'Secret key', {
        pattern: '^xnd_(?!public_)',
        help: 'Starts with xnd_. It needs read access to Balance.',
      }),
    ],
    modeInKey: true,
    request: (c) => ({
      url: 'https://api.xendit.co/balance',
      headers: basic(c.secretKey),
    }),
  },
  {
    key: 'midtrans',
    name: 'Midtrans',
    methods: 'GoPay, QRIS, cards and bank transfer',
    countries: ['ID'],
    dashboardUrl: 'https://dashboard.midtrans.com',
    fields: [MODE, secret('serverKey', 'Server key')],
    request: (c) => ({
      url: `https://api.${c.mode === 'live' ? '' : 'sandbox.'}midtrans.com/v2/${NO_SUCH_PAYMENT}/status`,
      headers: basic(c.serverKey),
    }),
    accepted: (r) => String(field(r, 'status_code')) === '404',
  },
  {
    key: 'paymongo',
    name: 'PayMongo',
    methods: 'GCash, Maya, QR Ph and cards',
    countries: ['PH'],
    dashboardUrl: 'https://dashboard.paymongo.com/developers',
    fields: [skKey('PayMongo')],
    modeInKey: true,
    request: (c) => ({
      url: 'https://api.paymongo.com/v1/webhooks',
      headers: basic(c.secretKey),
    }),
  },
  {
    key: 'omise',
    name: 'Omise (Opn Payments)',
    methods: 'PromptPay, cards, mobile banking and wallets',
    countries: list('TH JP SG MY'),
    dashboardUrl: 'https://dashboard.omise.co',
    fields: [
      secret('secretKey', 'Secret key', {
        pattern: '^skey_',
        help: 'Starts with skey_. The public key (pkey_) will not work here.',
      }),
    ],
    modeInKey: true,
    request: (c) => ({
      url: 'https://api.omise.co/account',
      headers: basic(c.secretKey),
    }),
  },
  {
    key: 'payjp',
    name: 'PAY.JP',
    methods: 'Cards and Apple Pay',
    countries: ['JP'],
    dashboardUrl: 'https://pay.jp/d/settings',
    fields: [skKey('PAY.JP')],
    modeInKey: true,
    request: (c) => ({
      url: 'https://api.pay.jp/v1/accounts',
      headers: basic(c.secretKey),
    }),
  },
  {
    key: 'tosspayments',
    name: 'Toss Payments',
    methods: 'Cards, Toss Pay, KakaoPay and bank transfer',
    countries: ['KR'],
    dashboardUrl: 'https://developers.tosspayments.com/my/api-keys',
    fields: [
      secret('secretKey', 'Secret key', {
        pattern: '^(test|live)_g?sk_',
        help: 'Starts with test_sk_, live_sk_, test_gsk_ or live_gsk_. The client key will not work here.',
      }),
    ],
    modeInKey: true,
    request: (c) => ({
      url: `https://api.tosspayments.com/v1/payments/orders/${NO_SUCH_PAYMENT}`,
      headers: basic(c.secretKey),
    }),
    accepted: (r) =>
      r.status === 404 && field(r, 'code') === 'NOT_FOUND_PAYMENT',
  },
];

function resultCode(r: GatewayReply): unknown {
  const messages = field(r, 'messages');
  return messages && typeof messages === 'object'
    ? (messages as { resultCode?: unknown }).resultCode
    : undefined;
}

export const paymentGatewayProviders = () =>
  PAYMENT_GATEWAYS.map((spec) => new PaymentGatewayProvider(spec));
