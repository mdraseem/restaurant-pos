import assert from "node:assert/strict";
import test from "node:test";
import { credentialsToSend, gatewaysForCountry } from "./payment-gateways.ts";

const gateway = (key: string, countries: string[] | null, connection: unknown = null) => ({
  key,
  name: key,
  description: "",
  countries,
  connection,
});

test("lists gateways for the country, with worldwide ones last", () => {
  const all = [gateway("paypal", null), gateway("razorpay", ["IN"]), gateway("stripe", ["AU", "IN"])];
  assert.deepEqual(gatewaysForCountry(all, "IN").map((g) => g.key), ["razorpay", "stripe", "paypal"]);
  assert.deepEqual(gatewaysForCountry(all, "AU").map((g) => g.key), ["stripe", "paypal"]);
  assert.deepEqual(gatewaysForCountry(all, "BT").map((g) => g.key), ["paypal"]);
});

test("a gateway already set up stays listed, first, in any country", () => {
  const all = [gateway("stripe", ["AU"]), gateway("razorpay", ["IN"], { id: "1" })];
  assert.deepEqual(gatewaysForCountry(all, "AU").map((g) => g.key), ["razorpay", "stripe"]);
});

test("blank secrets are kept, blank ordinary fields are cleared", () => {
  const fields = [
    { key: "apiKey", secret: true },
    { key: "livePrefix", secret: false },
  ];
  assert.deepEqual(credentialsToSend(fields, {}), { livePrefix: "" });
  assert.deepEqual(credentialsToSend(fields, { apiKey: " k ", livePrefix: "a" }), { apiKey: "k", livePrefix: "a" });
});
