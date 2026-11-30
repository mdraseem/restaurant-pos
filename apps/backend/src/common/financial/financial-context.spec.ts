import {
  resolveExistingOrderFinancialContext,
  resolveNewOrderFinancialContext,
  type ActiveFinancialProfileInput,
  type LegacyBranchFinancialContextInput,
} from './financial-context';

const legacyIndia: LegacyBranchFinancialContextInput = {
  country: 'IN',
  currency: 'INR',
  locale: 'en-IN',
  timezone: 'Asia/Kolkata',
  taxRegime: 'INDIA_GST',
  taxMode: 'INCLUSIVE',
  taxId: null,
  gstNumber: '27ABCDE1234F1Z5',
};

const activeAustralia: ActiveFinancialProfileInput = {
  country: 'AU',
  currency: 'AUD',
  locale: 'en-AU',
  timezone: 'Australia/Melbourne',
  taxRegime: 'AU_GST',
  taxMode: 'INCLUSIVE',
  taxIdentifier: '51824753556',
  standardTaxRate: 10,
};

describe('financial context resolver', () => {
  it('uses an active AU_GST profile instead of conflicting legacy India settings', () => {
    expect(
      resolveNewOrderFinancialContext({
        activeProfile: activeAustralia,
        legacyBranch: legacyIndia,
      }),
    ).toEqual({
      status: 'RESOLVED',
      source: 'ACTIVE_PROFILE',
      context: {
        country: 'AU', currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Melbourne',
        taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', taxIdentifier: '51824753556', standardTaxRate: 10,
      },
    });
  });

  it('resolves an active India profile including its GST identifier', () => {
    const result = resolveNewOrderFinancialContext({
      activeProfile: {
        ...legacyIndia,
        locale: 'en-IN',
        timezone: 'Asia/Kolkata',
        taxIdentifier: '27ABCDE1234F1Z5',
        standardTaxRate: '5',
      },
      legacyBranch: { ...legacyIndia, country: 'AU', currency: 'AUD', taxRegime: 'CUSTOM' },
    });

    expect(result).toMatchObject({
      status: 'RESOLVED', source: 'ACTIVE_PROFILE',
      context: { country: 'IN', currency: 'INR', taxRegime: 'INDIA_GST', taxIdentifier: '27ABCDE1234F1Z5', standardTaxRate: 5 },
    });
  });

  it('uses legacy branch settings only when no active profile exists', () => {
    expect(resolveNewOrderFinancialContext({ activeProfile: null, legacyBranch: legacyIndia }))
      .toMatchObject({
        status: 'RESOLVED', source: 'LEGACY_BRANCH',
        context: { country: 'IN', currency: 'INR', taxIdentifier: '27ABCDE1234F1Z5', standardTaxRate: null },
      });
  });

  it('keeps a saved order context despite current branch or profile changes', () => {
    const result = resolveExistingOrderFinancialContext({
      financialContext: {
        currency: 'GBP', locale: 'en-GB', timezone: 'Europe/London', taxRegime: 'EU_VAT', taxMode: 'INCLUSIVE',
        profileSnapshot: {
          country: 'GB', currency: 'GBP', locale: 'en-GB', timezone: 'Europe/London',
          taxRegime: 'EU_VAT', taxMode: 'INCLUSIVE', taxIdentifier: 'GB123', standardTaxRate: '20',
        },
      },
      legacyBranch: legacyIndia,
    });

    expect(result).toMatchObject({
      status: 'RESOLVED', source: 'ORDER_FINANCIAL_CONTEXT',
      context: { country: 'GB', currency: 'GBP', taxRegime: 'EU_VAT', taxIdentifier: 'GB123', standardTaxRate: 20 },
    });
  });

  it('uses legacy fallback, not an implied active profile, for a historical order without context', () => {
    expect(resolveExistingOrderFinancialContext({ financialContext: null, legacyBranch: legacyIndia }))
      .toMatchObject({ status: 'RESOLVED', source: 'LEGACY_BRANCH', context: { currency: 'INR' } });
  });

  it('returns invalid for missing or inconsistent authoritative contexts without falling back', () => {
    const missing = resolveExistingOrderFinancialContext({
      financialContext: { currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Melbourne', taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', profileSnapshot: {} },
      legacyBranch: legacyIndia,
    });
    const inconsistent = resolveNewOrderFinancialContext({
      activeProfile: { ...activeAustralia, standardTaxRate: 'not-a-number' },
      legacyBranch: legacyIndia,
    });

    expect(missing).toMatchObject({ status: 'INVALID', source: 'ORDER_FINANCIAL_CONTEXT' });
    expect(inconsistent).toMatchObject({ status: 'INVALID', source: 'ACTIVE_PROFILE' });
  });

  it('returns invalid for incomplete legacy fallback instead of inventing locale or timezone', () => {
    expect(resolveNewOrderFinancialContext({
      activeProfile: null,
      legacyBranch: { ...legacyIndia, locale: null, timezone: null },
    })).toMatchObject({ status: 'INVALID', source: 'LEGACY_BRANCH' });
  });

  it('is pure and does not mutate inputs', () => {
    const profile = Object.freeze({ ...activeAustralia });
    const branch = Object.freeze({ ...legacyIndia });
    const before = JSON.stringify({ profile, branch });

    resolveNewOrderFinancialContext({ activeProfile: profile, legacyBranch: branch });

    expect(JSON.stringify({ profile, branch })).toBe(before);
  });
});
