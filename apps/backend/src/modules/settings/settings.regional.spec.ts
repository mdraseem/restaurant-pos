import {
  branchSettingsSchema,
  restaurantSettingsSchema,
} from '@nodedr-restaurant/types';

describe('regional settings validation', () => {
  it('accepts ISO country/currency and IANA timezone values', () => {
    expect(
      restaurantSettingsSchema.parse({
        defaultCountry: 'au',
        currency: 'aud',
        timezone: 'Australia/Sydney',
      }),
    ).toMatchObject({ defaultCountry: 'AU', currency: 'AUD' });
    expect(branchSettingsSchema.parse({ country: 'GB' }).country).toBe('GB');
  });

  it('rejects syntactically valid but non-standard regional values', () => {
    expect(() =>
      restaurantSettingsSchema.parse({ defaultCountry: 'XX' }),
    ).toThrow();
    expect(() => restaurantSettingsSchema.parse({ currency: 'XYZ' })).toThrow();
    expect(() =>
      restaurantSettingsSchema.parse({ timezone: 'Mars/Olympus' }),
    ).toThrow();
    expect(() => branchSettingsSchema.parse({ country: 'EU' })).toThrow();
  });

  it('keeps a legacy restaurant country nullable', () => {
    expect(
      restaurantSettingsSchema.parse({ defaultCountry: null }).defaultCountry,
    ).toBeNull();
  });

  it('stores cleared optional text as null and leaves omitted fields alone', () => {
    for (const blank of ['', '   ', null]) {
      expect(restaurantSettingsSchema.parse({ legalName: blank })).toEqual({
        legalName: null,
      });
      expect(
        branchSettingsSchema.parse({ address: blank, phone: blank }),
      ).toEqual({ address: null, phone: null });
    }
    expect(restaurantSettingsSchema.parse({})).toStrictEqual({});
    expect(branchSettingsSchema.parse({ phone: ' 123 ' })).toEqual({
      phone: '123',
    });
  });
});
