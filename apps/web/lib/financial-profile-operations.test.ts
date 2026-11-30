import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifyProfileFailure, FinancialProfileOperations, isReviewedRevisionStale } from "./financial-profile-operations.ts";
import { buildFinancialProfilePayload, createFinancialProfileDraft, reconcileFinancialProfileDraftCurrency } from "./financial-profile-presentation.ts";

const draft = () => createFinancialProfileDraft({ branchId: "a", restaurantCurrency: "AUD", restaurantCountry: "AU", restaurantTimezone: "Australia/Melbourne", activeProfile: null });
const uuid = "a121a00f-512f-4967-a78d-9f3e060ec62f";

test("captures a detached immutable request and keeps its UUID on retry", () => {
  const store = new FinancialProfileOperations();
  const editable = draft();
  let generated = 0;
  const make = () => { generated++; return buildFinancialProfilePayload(editable, 0, uuid); };
  const original = store.begin("a", make)!;
  editable.locale = "en-GB";
  store.finish(original, false);
  store.setNotice("a", { kind: "uncertain", message: "uncertain" });
  const retry = store.begin("a", make)!;
  assert.strictEqual(retry, original);
  assert.equal(retry.branchId, "a");
  assert.equal(retry.dto.locale, "en-AU");
  assert.equal(retry.dto.expectedRevision, 0);
  assert.equal(retry.dto.operationId, uuid);
  assert.equal(generated, 1);
  assert.ok(Object.isFrozen(retry) && Object.isFrozen(retry.dto));
});

test("unsupported draft changes do not replace an unresolved immutable retry", () => {
  const store = new FinancialProfileOperations();
  const original = store.begin("a", () => buildFinancialProfilePayload(draft(), 4, uuid))!;
  store.finish(original, false);
  store.setNotice("a", { kind: "uncertain", message: "uncertain" });

  const unsupportedDraft = {
    ...draft(),
    issuancePolicy: "ON_SUPPLY" as const,
  };
  const retry = store.begin("a", () => buildFinancialProfilePayload(unsupportedDraft, 5, "f121a00f-512f-4967-a78d-9f3e060ec62f"))!;

  assert.strictEqual(retry, original);
  assert.equal(retry.dto.issuancePolicy, "ON_FINAL_SETTLEMENT");
  assert.equal(retry.dto.expectedRevision, 4);
  assert.equal(retry.dto.operationId, uuid);
});

test("persisted currency changes never alter an unresolved immutable operation", () => {
  const store = new FinancialProfileOperations();
  const originalDraft = draft();
  const original = store.begin("a", () => buildFinancialProfilePayload(originalDraft, 7, uuid))!;
  store.finish(original, false);
  store.setNotice("a", { kind: "uncertain", message: "uncertain" });

  const reconciledDraft = reconcileFinancialProfileDraftCurrency(originalDraft, "USD");
  const retry = store.begin("a", () => buildFinancialProfilePayload(reconciledDraft, 8, "f121a00f-512f-4967-a78d-9f3e060ec62f"))!;
  assert.strictEqual(retry, original);
  assert.equal(retry.branchId, "a");
  assert.equal(retry.dto.currency, "AUD");
  assert.equal(retry.dto.expectedRevision, 7);
  assert.equal(retry.dto.operationId, uuid);
});

test("branch switches preserve unresolved requests and isolate retries", () => {
  const store = new FinancialProfileOperations();
  const a = store.begin("a", () => buildFinancialProfilePayload(draft(), 1, uuid))!;
  store.finish(a, false);
  const b = store.begin("b", () => buildFinancialProfilePayload(draft(), 2, "f121a00f-512f-4967-a78d-9f3e060ec62f"))!;
  assert.equal(store.get("a"), a);
  assert.equal(store.get("b"), b);
  assert.equal(store.get("a")?.dto.operationId, uuid);
  assert.notEqual(a.dto.operationId, b.dto.operationId);
});

test("synchronous per-branch guard blocks double clicks and late completion is isolated", () => {
  const store = new FinancialProfileOperations();
  let calls = 0;
  const create = () => { calls++; return buildFinancialProfilePayload(draft(), 0, uuid); };
  const a = store.begin("a", create)!;
  assert.equal(store.begin("a", create), undefined);
  const b = store.begin("b", create)!;
  assert.equal(calls, 2);
  store.finish(a, true);
  assert.equal(store.get("a"), undefined);
  assert.equal(store.get("b"), b);
  assert.equal(store.isPending("b"), true);
  assert.equal(store.begin("b", create), undefined);
});

test("Settings owns branch operations above the keyed form and submits the stored branch and payload", () => {
  const page = readFileSync(new URL("../app/(dashboard)/settings/page.tsx", import.meta.url), "utf8");
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(page, /useState\(\(\) => new FinancialProfileOperations\(\)\)/);
  assert.match(page, /profileOperations=\{profileOperations\}/);
  assert.match(card, /targetBranchId: operation\.branchId, dto: operation\.dto/);
  assert.match(card, /operations\.begin\(branchId/);
  assert.match(card, /Retry original request/);
});

test("revision zero stays valid and only a changed authoritative revision stales a review", () => {
  assert.equal(isReviewedRevisionStale(0, 0), false);
  assert.equal(isReviewedRevisionStale(0, 1), true);
  assert.equal(isReviewedRevisionStale(7, 7), false);
});

test("classifies known API rejections conservatively", () => {
  assert.equal(classifyProfileFailure(undefined), "ambiguous");
  assert.equal(classifyProfileFailure(503), "ambiguous");
  assert.equal(classifyProfileFailure(409), "ambiguous");
  assert.equal(classifyProfileFailure(400), "definitive");
  assert.equal(classifyProfileFailure(403), "definitive");
  assert.equal(classifyProfileFailure(409, "FINANCIAL_PROFILE_REVISION_CONFLICT"), "revision-conflict");
  assert.equal(classifyProfileFailure(409, "FINANCIAL_PROFILE_OPERATION_CONFLICT"), "operation-conflict");
});

test("a stale review is visibly invalidated and cannot submit until reviewed again", () => {
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /isReviewedRevisionStale\(reviewedRevision, revision\)/);
  assert.match(card, /The financial configuration changed after this draft was reviewed/);
  assert.match(card, /revision !== reviewedRevision/);
  assert.match(card, /setReviewedCurrency\(persistedCurrency\); setReviewedRevision\(revision\); setConfirming\(true\)/);
  assert.doesNotMatch(card, /key=\{`\$\{branchId\}-\$\{active\?\.version/);
});

test("an uncertain retry keeps its original request after definitive retry rejection", () => {
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /retryAttempt && kind === "definitive"/);
  assert.match(card, /operations\.finish\(operation, false\)/);
  assert.match(card, /The retry was rejected, but the original request outcome is still uncertain/);
});

test("a definitive first-attempt rejection resolves the operation for correction or review", () => {
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /kind === "definitive" && !retryAttempt/);
  assert.match(card, /operations\.finish\(operation, true\)/);
  assert.match(card, /kind: "rejected"/);
});

test("coded conflicts stop automatic submission and require an explicit review", () => {
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  const operations = readFileSync(new URL("./financial-profile-operations.ts", import.meta.url), "utf8");
  assert.match(operations, /FINANCIAL_PROFILE_REVISION_CONFLICT/);
  assert.match(operations, /FINANCIAL_PROFILE_OPERATION_CONFLICT/);
  assert.match(card, /Review current configuration/);
  assert.match(card, /setConfirming\(false\)/);
  assert.match(card, /The financial configuration changed/);
});

test("success is recorded before refresh and recovery refresh performs no creation POST", () => {
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  const hook = readFileSync(new URL("../hooks/use-tax-profiles.ts", import.meta.url), "utf8");
  assert.match(card, /operations\.finish\(operation, true\);\s*operations\.setNotice\(operation\.branchId, \{ kind: "refreshing"/);
  assert.match(card, /await profiles\.create\.mutateAsync\(\{ targetBranchId: operation\.branchId, dto: operation\.dto \}\);\s*operations\.finish\(operation, true\)/);
  assert.match(card, /The financial profile was saved, but updated configuration could not be loaded/);
  const refreshImplementation = hook.split("const refresh = async")[1];
  assert.ok(refreshImplementation);
  assert.doesNotMatch(refreshImplementation, /api\.post/);
  assert.match(refreshImplementation, /current-state/);
  assert.match(refreshImplementation, /tax-profiles\/versions/);
  assert.match(refreshImplementation, /settings\?branchId/);
  assert.match(refreshImplementation, /settings\/display\?branchId/);
  assert.match(refreshImplementation, /\["settings", targetBranchId, "display"\]/);
  assert.match(refreshImplementation, /cancelQueries\(\{ queryKey: \["tax-profiles", targetBranchId\] \}\)/);
});

test("refresh outcomes and notices are keyed to the submitted branch", () => {
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /profiles\.refresh\(operation\.branchId\)/);
  assert.match(card, /operations\.setNotice\(operation\.branchId/);
  assert.match(card, /operations\.finish\(operation, false\)/);
});
