import {
  NO_CAPABILITIES,
  type CredentialField,
  type IntegrationProvider,
  type ProviderContext,
  type TestResult,
} from './provider';

type Credentials = Record<string, string>;

export interface GatewayRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
}

export interface GatewayReply {
  status: number;
  /** Parsed JSON, or null when the gateway answered with something else. */
  body: Record<string, unknown> | unknown[] | null;
}

export interface GatewaySpec {
  key: string;
  name: string;
  /** Payment methods the gateway offers, in plain words. */
  methods: string;
  /** ISO countries whose businesses can sign up; null when nearly all can. */
  countries: string[] | null;
  /** Where the owner finds the keys. */
  dashboardUrl: string;
  fields: CredentialField[];
  /** True when the key itself says whether it is a test or a live key. */
  modeInKey?: boolean;
  /** A problem that no single field shows, e.g. one needed only for live. */
  validate?: (c: Credentials) => string | null;
  /**
   * A read-only call that only works with valid keys. The host must be fixed
   * here or chosen from validated options, never taken from free text.
   */
  request: (c: Credentials) => GatewayRequest;
  /** Proof the keys work. Default: a 2xx JSON answer. */
  accepted?: (r: GatewayReply) => boolean;
  /** Proof the keys are wrong. Default: 401. */
  rejected?: (r: GatewayReply) => boolean;
}

const TIMEOUT_MS = 10_000;

export class PaymentGatewayProvider implements IntegrationProvider {
  readonly category = 'PAYMENT' as const;
  readonly capabilities = NO_CAPABILITIES;
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly countries: string[] | null;
  readonly dashboardUrl: string;
  readonly credentialFields: CredentialField[];

  constructor(private readonly spec: GatewaySpec) {
    this.key = spec.key;
    this.name = spec.name;
    this.description = spec.methods;
    this.countries = spec.countries;
    this.dashboardUrl = spec.dashboardUrl;
    this.credentialFields = spec.fields;
  }

  modeOf(c: Credentials): 'test' | 'live' | null {
    if (c.mode === 'test' || c.mode === 'live') return c.mode;
    if (!this.spec.modeInKey) return null;
    return Object.values(c).some((v) => /(^|_)(test|development)[_-]/i.test(v))
      ? 'test'
      : 'live';
  }

  validate(c: Credentials): string | null {
    return this.spec.validate?.(c) ?? null;
  }

  async testConnection({ credentials }: ProviderContext): Promise<TestResult> {
    let reply: GatewayReply;
    try {
      const { url, ...init } = this.spec.request(credentials);
      const res = await fetch(url, {
        ...init,
        // A redirect would carry the keys to an address we did not choose.
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      reply = { status: res.status, body: parseJson(await res.text()) };
    } catch {
      return {
        ok: false,
        status: 'SYNC_ERROR',
        message: `Could not reach ${this.name}. Check this server's internet connection and try again.`,
      };
    }

    const accepted =
      this.spec.accepted ??
      ((r) => r.status >= 200 && r.status < 300 && r.body !== null);
    const rejected = this.spec.rejected ?? ((r) => r.status === 401);
    if (accepted(reply)) {
      return {
        ok: true,
        status: 'CONNECTED',
        message: `${this.name} accepted these keys.`,
      };
    }
    if (rejected(reply)) {
      return {
        ok: false,
        status: 'AUTH_EXPIRED',
        message: `${this.name} did not accept these keys. Check that you copied them in full, and that test and live keys are not mixed.`,
      };
    }
    return {
      ok: false,
      status: 'SYNC_ERROR',
      message:
        reply.status === 403
          ? `${this.name} refused the check (403). The key may be missing a permission, or access may be limited to certain servers.`
          : `${this.name} gave an unexpected answer (${reply.status}), so the keys could not be checked. Try again later.`,
    };
  }
}

function parseJson(text: string): GatewayReply['body'] {
  try {
    // Authorize.net starts its JSON with a byte order mark, and bKash puts raw
    // line breaks inside strings.
    const value: unknown = JSON.parse(
      text.replace(/^\uFEFF/, '').replace(/[\r\n\t]/g, ' '),
    );
    return typeof value === 'object' ? (value as GatewayReply['body']) : null;
  } catch {
    return null;
  }
}
