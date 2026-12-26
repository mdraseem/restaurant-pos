import assert from "node:assert/strict";
import test from "node:test";
import {
  isoCountryCodeSchema,
  isoCurrencyCodeSchema,
  ianaTimezoneSchema,
  REGIONAL_COUNTRIES,
  REGIONAL_CURRENCIES,
  REGIONAL_TIMEZONES,
} from "@nodedr-restaurant/types";
import { countryOptions, currencyOptions, timezoneOptions, withSavedOption } from "./regional-options.ts";

test("every option is unique and accepted by the server's validation", () => {
  for (const [options, schema] of [
    [countryOptions(), isoCountryCodeSchema],
    [currencyOptions(), isoCurrencyCodeSchema],
    [timezoneOptions(), ianaTimezoneSchema],
  ] as const) {
    assert.equal(new Set(options.map((o) => o.value)).size, options.length);
    for (const { value } of options) assert.ok(schema.safeParse(value).success, value);
  }
});

test("lists are complete, with the common choices first", () => {
  assert.ok(countryOptions().length > 230 && countryOptions().length < 255, String(countryOptions().length));
  assert.ok(currencyOptions().length > 135, String(currencyOptions().length));
  assert.ok(timezoneOptions().length > 400, String(timezoneOptions().length));
  assert.deepEqual(countryOptions().slice(0, REGIONAL_COUNTRIES.length).map((o) => o.value), REGIONAL_COUNTRIES.map(([c]) => c));
  assert.deepEqual(currencyOptions().slice(0, REGIONAL_CURRENCIES.length).map((o) => o.value), REGIONAL_CURRENCIES.map(([c]) => c));
  assert.deepEqual(timezoneOptions().slice(0, REGIONAL_TIMEZONES.length).map((o) => o.value), [...REGIONAL_TIMEZONES]);
});

test("aliases, retired and three-decimal codes are left out", () => {
  const countries = new Set(countryOptions().map((o) => o.value));
  for (const code of ["UK", "SU", "EU", "XA"]) assert.ok(!countries.has(code), code);
  const currencies = new Set(currencyOptions().map((o) => o.value));
  for (const code of ["DEM", "KWD", "BHD"]) assert.ok(!currencies.has(code), code);
  assert.ok(!timezoneOptions().some((o) => o.value === "Asia/Calcutta"));
});

test("a saved value outside the list stays selectable", () => {
  assert.deepEqual(withSavedOption(currencyOptions(), "KWD")[0], { value: "KWD", label: "KWD" });
  assert.equal(withSavedOption(currencyOptions(), "INR"), currencyOptions());
  assert.equal(withSavedOption(currencyOptions(), ""), currencyOptions());
});
