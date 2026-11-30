import { ServiceUnavailableException } from '@nestjs/common';
import { resolvePublicFinancialMetadata } from './public-financial-metadata';

const legacyIndia = {
  country: 'IN',
  currency: 'INR',
  locale: 'en-IN',
  timezone: 'Asia/Kolkata',
  taxRegime: 'INDIA_GST',
  taxMode: 'INCLUSIVE',
  taxId: '27ABCDE1234F1Z5',
  gstNumber: '27ABCDE1234F1Z5',
  taxLabel: null,
} as const;

describe('resolvePublicFinancialMetadata', () => {
  it('uses an active Australian profile as one authoritative context', () => {
    expect(
      resolvePublicFinancialMetadata({
        activeProfile: {
          country: 'AU',
          currency: 'AUD',
          locale: 'en-AU',
          timezone: 'Australia/Melbourne',
          taxRegime: 'AU_GST',
          taxMode: 'INCLUSIVE',
          taxIdentifier: '51824753556',
          standardTaxRate: '10',
        },
        legacyBranch: { ...legacyIndia, taxMode: 'EXCLUSIVE' },
      }),
    ).toEqual({
      country: 'AU',
      currency: 'AUD',
      locale: 'en-AU',
      timezone: 'Australia/Melbourne',
      taxRegime: 'AU_GST',
      taxMode: 'INCLUSIVE',
      taxLabel: 'GST',
    });
  });

  it('preserves active Indian and legacy CUSTOM presentation', () => {
    expect(
      resolvePublicFinancialMetadata({
        activeProfile: {
          ...legacyIndia,
          taxIdentifier: '27ABCDE1234F1Z5',
          standardTaxRate: 5,
        },
        legacyBranch: { ...legacyIndia, currency: 'AUD', taxRegime: 'CUSTOM' },
      }),
    ).toMatchObject({
      currency: 'INR',
      taxRegime: 'INDIA_GST',
      taxLabel: 'GST',
    });

    expect(
      resolvePublicFinancialMetadata({
        activeProfile: null,
        legacyBranch: {
          ...legacyIndia,
          taxRegime: 'CUSTOM',
          taxLabel: 'Service Tax',
        },
      }),
    ).toMatchObject({ taxRegime: 'CUSTOM', taxLabel: 'Service Tax' });
  });

  it('rejects invalid active profiles instead of falling back to legacy settings', () => {
    expect(() =>
      resolvePublicFinancialMetadata({
        activeProfile: {
          country: 'AU',
          currency: 'AUD',
          locale: 'en-AU',
          timezone: 'Australia/Melbourne',
          taxRegime: 'AU_GST',
          taxMode: 'INCLUSIVE',
          standardTaxRate: 'invalid',
        },
        legacyBranch: legacyIndia,
      }),
    ).toThrow(ServiceUnavailableException);
  });
});
