"use client";

import { useMemo, useState } from "react";
import { ApiError } from "@/lib/api";
import { classifyProfileFailure, isReviewedRevisionStale, type FinancialProfileOperations, type ProfileOperation, type ProfileOperationNotice } from "@/lib/financial-profile-operations";
import type { RestaurantSettings } from "@/hooks/use-settings";
import type { FinancialProfileVersion } from "@/hooks/use-tax-profiles";
import { useTaxProfiles } from "@/hooks/use-tax-profiles";
import {
  authoritativeCurrency,
  buildFinancialProfilePayload,
  canSubmitFinancialProfile,
  CONFIGURABLE_TAX_REGIMES,
  createFinancialProfileDraft,
  financialProfileChanges,
  financialProfileDraftIssues,
  issuancePolicyLabel,
  reconcileFinancialProfileDraftCurrency,
  type ExistingFinancialProfile,
  type FinancialProfileDraft,
} from "@/lib/financial-profile-presentation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

export type FinancialProfileState = "ACTIVE" | "NONE" | "UNRESOLVED";

const regimeLabels: Record<(typeof CONFIGURABLE_TAX_REGIMES)[number], string> = {
  AU_GST: "Australian GST",
  INDIA_GST: "India GST",
  US_SALES_TAX: "US sales tax",
  EU_VAT: "EU VAT",
  ES_IVA: "Spain IVA",
};

function asExisting(profile: FinancialProfileVersion | null): ExistingFinancialProfile | null {
  return profile;
}

export function financialProfileState(
  current: ReturnType<typeof useTaxProfiles>["current"],
): FinancialProfileState {
  if (!current.data) return "UNRESOLVED";
  return current.data.profile ? "ACTIVE" : "NONE";
}

function classifyFinancialProfileError(error: unknown) {
  if (!(error instanceof ApiError)) return classifyProfileFailure(undefined);
  return classifyProfileFailure(error.status, error.code);
}

export function FinancialProfileCard({
  branchId,
  restaurant,
  profiles,
  operations,
  refreshOperations,
  currencyAuthorityStatus,
}: {
  branchId: string | null;
  restaurant: RestaurantSettings;
  profiles: ReturnType<typeof useTaxProfiles>;
  operations: FinancialProfileOperations;
  refreshOperations: () => void;
  currencyAuthorityStatus: "READY" | "REFRESHING" | "UNAVAILABLE";
}) {
  const state = financialProfileState(profiles.current);
  const active = profiles.current.data?.profile ?? null;

  if (!branchId) {
    return <ProfileCardNotice title="Financial profile" detail="Choose a branch to view financial configuration." />;
  }
  const unresolved = operations.get(branchId);
  const notice = operations.getNotice(branchId);
  const refreshOnly = async () => {
    try {
      await profiles.refresh(branchId);
      if (notice?.kind === "revision-conflict" || notice?.kind === "operation-conflict") {
        operations.setNotice(branchId, { ...notice, refreshFailed: false });
      } else {
        operations.clearNotice(branchId);
      }
    } catch {
      if (notice) operations.setNotice(branchId, { ...notice, refreshFailed: true });
    } finally {
      refreshOperations();
    }
  };
  const execute = async (operation: ProfileOperation, retryAttempt: boolean) => {
    try {
      await profiles.create.mutateAsync({ targetBranchId: operation.branchId, dto: operation.dto });
      operations.finish(operation, true);
      operations.setNotice(operation.branchId, { kind: "refreshing", message: "Financial profile saved. Loading the updated configuration…" });
      refreshOperations();
      try {
        await profiles.refresh(operation.branchId);
        operations.clearNotice(operation.branchId);
      } catch {
        operations.setNotice(operation.branchId, { kind: "refresh-failed", message: "The financial profile was saved, but updated configuration could not be loaded. Refresh the configuration before creating another profile." });
      }
    } catch (error) {
      const kind = classifyFinancialProfileError(error);
      if (kind === "revision-conflict" || kind === "operation-conflict") {
        const conflictNotice: ProfileOperationNotice = {
          kind,
          refreshPending: true,
          message: kind === "revision-conflict"
            ? "The financial configuration changed. Review the latest configuration before creating another version."
            : "This operation ID conflicts with a different request. Review the latest configuration before continuing.",
        };
        operations.finish(operation, true);
        operations.setNotice(operation.branchId, conflictNotice);
        try {
          await profiles.refresh(operation.branchId);
          operations.setNotice(operation.branchId, { ...conflictNotice, refreshPending: false, refreshFailed: false });
        } catch {
          operations.setNotice(operation.branchId, { ...conflictNotice, refreshPending: false, refreshFailed: true });
        }
      } else if (kind === "definitive" && !retryAttempt) {
        operations.finish(operation, true);
        operations.setNotice(operation.branchId, {
          kind: "rejected",
          message: error instanceof Error ? error.message : "The request was rejected. Review the configuration and try again.",
        });
      } else {
        operations.finish(operation, false);
        operations.setNotice(operation.branchId, {
          kind: "uncertain",
          message: retryAttempt && kind === "definitive"
            ? `The retry was rejected, but the original request outcome is still uncertain. ${error instanceof Error ? error.message : "Retry after checking access and configuration."}`
            : `The request outcome is uncertain. Retry the exact original request. ${error instanceof Error ? error.message : ""}`,
        });
      }
    } finally {
      refreshOperations();
    }
  };
  if (unresolved) {
    const retry = async () => {
      const operation = operations.begin(branchId, () => unresolved.dto);
      if (!operation) return;
      refreshOperations();
      await execute(operation, true);
    };
    return <Card className="gap-3 p-6 lg:col-span-2"><ProfileHeading /><p className="text-sm" role="alert">{notice?.message ?? "The previous request may not have completed. Retry the original request before starting another configuration."}</p><Button type="button" onClick={() => void retry()} disabled={operations.isPending(branchId)}>Retry original request</Button></Card>;
  }
  if (notice?.kind === "refreshing" || notice?.kind === "refresh-failed") {
    return <Card className="gap-3 p-6 lg:col-span-2"><ProfileHeading /><p className="text-sm" role="status">{notice.message}</p>{notice.kind === "refresh-failed" && <Button type="button" onClick={() => void refreshOnly()} disabled={operations.isPending(branchId)}>Refresh configuration</Button>}</Card>;
  }
  if ((notice?.kind === "revision-conflict" || notice?.kind === "operation-conflict") && notice.refreshFailed) {
    return <Card className="gap-3 p-6 lg:col-span-2"><ProfileHeading /><p className="text-sm" role="alert">{notice.message} The latest configuration could not be loaded.</p><Button type="button" onClick={() => void refreshOnly()} disabled={operations.isPending(branchId)}>Refresh configuration</Button></Card>;
  }
  if (state === "UNRESOLVED") {
    return (
      <ProfileCardNotice
        title="Financial profile"
        detail={profiles.current.isError
          ? profiles.create.isSuccess
            ? "The profile was created, but refreshed financial metadata could not be loaded. Legacy tax settings remain locked until this is resolved."
            : "Financial profile settings could not be loaded. Legacy tax settings remain locked until this is resolved."
          : "Loading financial profile settings…"}
      />
    );
  }
  if (active?.taxRegime === "CUSTOM") {
    return (
      <Card className="gap-4 p-6 lg:col-span-2">
        <ProfileHeading />
        <ProfileSummary profile={active} />
        <p className="rounded-lg border border-border bg-muted/50 p-3 text-sm text-muted-foreground">
          This active CUSTOM financial profile is preserved. Creating replacement CUSTOM profiles is not available in this Settings workflow.
        </p>
        <ProfileHistory profiles={profiles.history.data} loading={profiles.history.isLoading} error={profiles.history.isError} />
      </Card>
    );
  }
  return (
    <FinancialProfileCardContent
      branchId={branchId}
      restaurant={restaurant}
      active={active}
      revision={profiles.current.data!.revision}
      profiles={profiles}
      currencyAuthorityStatus={currencyAuthorityStatus}
      operations={operations}
      refreshOperations={refreshOperations}
      execute={execute}
      notice={notice}
    />
  );
}

function FinancialProfileCardContent({
  branchId,
  restaurant,
  active,
  revision,
  profiles,
  currencyAuthorityStatus,
  operations,
  refreshOperations,
  execute,
  notice,
}: {
  branchId: string;
  restaurant: RestaurantSettings;
  active: FinancialProfileVersion | null;
  revision: number;
  profiles: ReturnType<typeof useTaxProfiles>;
  currencyAuthorityStatus: "READY" | "REFRESHING" | "UNAVAILABLE";
  operations: FinancialProfileOperations;
  refreshOperations: () => void;
  execute: (operation: ProfileOperation, retryAttempt: boolean) => Promise<void>;
  notice: ProfileOperationNotice | undefined;
}) {
  const [draft, setDraft] = useState(() =>
    createFinancialProfileDraft({
      branchId,
      restaurantCurrency: restaurant.currency,
      restaurantCountry: restaurant.defaultCountry,
      restaurantTimezone: restaurant.timezone,
      activeProfile: asExisting(active),
    }),
  );
  const persistedCurrency = authoritativeCurrency(restaurant.currency);
  const [confirming, setConfirming] = useState(false);
  const [reviewedCurrency, setReviewedCurrency] = useState(persistedCurrency);
  const [reviewedRevision, setReviewedRevision] = useState(revision);
  const retryRequest = operations.get(branchId);
  const submitting = operations.isPending(branchId);
  const currencyAvailable = currencyAuthorityStatus === "READY" && persistedCurrency !== null;
  const draftCurrencyMatches = persistedCurrency !== null && draft.currency === persistedCurrency;
  const reviewedDraft = useMemo(
    () => reconcileFinancialProfileDraftCurrency(draft, persistedCurrency),
    [draft, persistedCurrency],
  );
  const issues = useMemo(() => financialProfileDraftIssues(reviewedDraft), [reviewedDraft]);
  const canReview = canSubmitFinancialProfile({
    draftBranchId: draft.branchId,
    activeBranchId: branchId,
    isPending: submitting,
    issues,
  }) && currencyAvailable && !profiles.current.isFetching && profiles.current.isSuccess && !profiles.current.isError;
  const canSubmit = canReview && draftCurrencyMatches;
  const changes = financialProfileChanges(active, reviewedDraft);
  const currencyConfirmationStale = confirming && (
    !currencyAvailable || !draftCurrencyMatches || reviewedCurrency !== persistedCurrency
  );
  const confirmationStale = confirming && (
    isReviewedRevisionStale(reviewedRevision, revision) || currencyConfirmationStale
  );

  const update = <K extends keyof FinancialProfileDraft>(key: K, value: FinancialProfileDraft[K]) => {
    setConfirming(false);
    if (operations.getNotice(branchId)?.kind === "rejected") operations.clearNotice(branchId);
    setDraft((current) => ({ ...current, [key]: value }));
    refreshOperations();
  };

  const submit = async () => {
    if ((!retryRequest && (!canSubmit || !currencyAvailable || !draftCurrencyMatches)) || submitting || profiles.current.isFetching || !profiles.current.isSuccess || profiles.current.isError) return;
    const operation = operations.begin(branchId, () => buildFinancialProfilePayload(draft, reviewedRevision, crypto.randomUUID()));
    if (!operation) return;
    refreshOperations();
    await execute(operation, false);
  };

  const refreshConflict = async () => {
    if (!notice || (notice.kind !== "revision-conflict" && notice.kind !== "operation-conflict")) return;
    try {
      await profiles.refresh(branchId);
      operations.setNotice(branchId, { ...notice, refreshFailed: false });
    } catch {
      operations.setNotice(branchId, { ...notice, refreshFailed: true });
    } finally {
      refreshOperations();
    }
  };

  return (
    <Card className="gap-4 p-6 lg:col-span-2">
      <ProfileHeading />
      {active ? (
        <>
          <ProfileSummary profile={active} />
          <p className="text-xs text-muted-foreground">
            New versions apply to new orders only. Profile-backed existing orders retain their saved financial context.
          </p>
        </>
      ) : (
        <p className="rounded-lg border border-border bg-muted/50 p-3 text-sm text-muted-foreground">
          No active financial profile. This initial profile activates immediately and prevents later restaurant currency changes under the existing safety guard.
        </p>
      )}

      <div className="border-t border-border pt-4">
        <h3 className="text-sm font-medium text-foreground">
          {active ? "Create replacement version" : "Configure initial financial profile"}
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Currency is the saved restaurant currency and cannot be changed here. Existing prices and item-specific tax rates are not converted or updated.
        </p>
      </div>

      <ProfileForm draft={draft} update={update} restaurantCurrency={currencyAvailable ? persistedCurrency : ""} />

      {currencyAuthorityStatus !== "READY" && (
        <p className="rounded-lg border border-muted-foreground/30 bg-muted/50 p-3 text-sm text-muted-foreground" role="status">
          {currencyAuthorityStatus === "REFRESHING"
            ? "Refreshing the persisted restaurant currency. Profile creation is temporarily unavailable."
            : "The persisted restaurant currency is unavailable. Profile creation is locked until it can be confirmed."}
        </p>
      )}
      {currencyAuthorityStatus === "READY" && persistedCurrency === null && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
          No persisted restaurant currency is available. Configure it in Restaurant settings and reload before creating a financial profile.
        </p>
      )}
      {profiles.current.isFetching && profiles.current.data && (
        <p className="rounded-lg border border-muted-foreground/30 bg-muted/50 p-3 text-sm text-muted-foreground" role="status">
          Refreshing authoritative financial profile state. Profile configuration is temporarily locked.
        </p>
      )}
      {profiles.current.isError && profiles.current.data && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
          Authoritative financial profile state is unavailable. The last confirmed profile is shown, but new profile creation is locked.
        </p>
      )}
      {(draft.currency !== persistedCurrency || reviewedCurrency !== persistedCurrency) && persistedCurrency !== null && currencyAuthorityStatus === "READY" && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
          The persisted restaurant currency changed to {persistedCurrency}. The draft was updated only for currency; review the remaining configuration and confirm it again.
        </p>
      )}

      {issues.length > 0 && (
        <ul className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {issues.map((issue) => <li key={issue}>{issue}</li>)}
        </ul>
      )}
      {notice?.kind === "rejected" && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{notice.message}</p>}
      {notice && notice.kind !== "refreshing" && notice.kind !== "refresh-failed" && notice.kind !== "uncertain" && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm" role="alert">
          <p>{notice.message}</p>
          {(notice.kind === "revision-conflict" || notice.kind === "operation-conflict") && (
            notice.refreshPending
              ? <p className="mt-2 text-sm text-muted-foreground" role="status">Refreshing authoritative financial configuration.</p>
              : notice.refreshFailed
              ? <Button type="button" variant="outline" className="mt-2" onClick={() => void refreshConflict()}>Refresh configuration</Button>
              : <Button type="button" variant="outline" className="mt-2" onClick={() => { operations.clearNotice(branchId); setConfirming(false); setReviewedRevision(revision); refreshOperations(); }}>Review current configuration</Button>
          )}
        </div>
      )}
      {confirmationStale && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">The financial configuration changed after this draft was reviewed. Review it again before confirming.</p>}

      {retryRequest ? (
        <div className="flex flex-col gap-2 rounded-lg border border-destructive/30 p-4">
          <p className="text-sm">The previous request may not have completed. Retry the original request before starting another configuration.</p>
          <Button type="button" onClick={() => void submit()} disabled={submitting}>Retry original request</Button>
        </div>
      ) : confirming && !confirmationStale && notice?.kind !== "revision-conflict" && notice?.kind !== "operation-conflict" && notice?.kind !== "rejected" ? (
        <div className="flex flex-col gap-3 rounded-lg border border-primary/30 bg-primary/5 p-4">
          <p className="font-medium text-foreground">
            {active ? `Create version ${active.version + 1} and retire version ${active.version}?` : "Activate this financial profile now?"}
          </p>
          {active ? (
            <div className="text-sm text-muted-foreground">
              {changes.length > 0 ? (
                <ul className="space-y-1">
                  {changes.map((change) => (
                    <li key={change.field}>
                      <span className="font-medium text-foreground">{change.field}:</span>{" "}
                      Previous: {change.previousValue}; proposed: {change.proposedValue}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No normalized financial values change. Creating another immutable version is still available.</p>
              )}
              <p className="mt-2">Unchanged menu prices can produce different new-order totals if tax mode changes.</p>
            </div>
          ) : (
            <div>
              <p className="text-sm text-muted-foreground">Proposed initial financial configuration:</p>
              <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                {changes.map((change) => (
                  <li key={change.field}>
                    <span className="font-medium text-foreground">{change.field}:</span>{" "}
                    Proposed: {change.proposedValue}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            {active
              ? "New orders use the new profile. Profile-backed existing orders retain saved context; legacy unsnapshotted orders remain on legacy fallback."
              : "The profile becomes active immediately. Existing prices and item tax rates are unchanged."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void submit()} disabled={!canSubmit || revision !== reviewedRevision || profiles.current.isFetching || !profiles.current.isSuccess || profiles.current.isError || currencyAuthorityStatus !== "READY" || !draftCurrencyMatches}>
              {profiles.create.isPending ? "Creating…" : active ? "Confirm new version" : "Confirm activation"}
            </Button>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)} disabled={submitting}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" className="self-start" onClick={() => { if (notice?.kind === "rejected") operations.clearNotice(branchId); setDraft((current) => reconcileFinancialProfileDraftCurrency(current, persistedCurrency)); setReviewedCurrency(persistedCurrency); setReviewedRevision(revision); setConfirming(true); refreshOperations(); }} disabled={!canReview || currencyAuthorityStatus !== "READY"}>
          {active ? "Review replacement" : "Review initial profile"}
        </Button>
      )}

      <ProfileHistory profiles={profiles.history.data} loading={profiles.history.isLoading} error={profiles.history.isError} />
    </Card>
  );
}

function ProfileHeading() {
  return (
    <div>
      <h2 className="text-[18px] font-medium text-foreground">Financial profile</h2>
      <p className="text-sm text-muted-foreground">Versioned financial settings for new transactions. Historical records retain saved context.</p>
    </div>
  );
}

function ProfileCardNotice({ title, detail }: { title: string; detail: string }) {
  return (
    <Card className="gap-2 p-6 lg:col-span-2">
      <h2 className="text-[18px] font-medium text-foreground">{title}</h2>
      <p className="text-sm text-muted-foreground">{detail}</p>
    </Card>
  );
}

function ProfileForm({
  draft,
  update,
  restaurantCurrency,
}: {
  draft: FinancialProfileDraft;
  update: <K extends keyof FinancialProfileDraft>(key: K, value: FinancialProfileDraft[K]) => void;
  restaurantCurrency: string;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Country" htmlFor="profile-country">
        <Input id="profile-country" value={draft.country} maxLength={2} onChange={(event) => update("country", event.target.value.toUpperCase())} required />
      </Field>
      <Field label="Currency" htmlFor="profile-currency">
        <Input id="profile-currency" value={restaurantCurrency} readOnly aria-readonly="true" />
      </Field>
      <Field label="Locale" htmlFor="profile-locale">
        <Input id="profile-locale" value={draft.locale} onChange={(event) => update("locale", event.target.value)} required />
      </Field>
      <Field label="Timezone" htmlFor="profile-timezone">
        <Input id="profile-timezone" list="profile-timezones" value={draft.timezone} onChange={(event) => update("timezone", event.target.value)} required />
        <datalist id="profile-timezones"><option value="Australia/Melbourne" /><option value="Australia/Sydney" /><option value="Asia/Kolkata" /></datalist>
      </Field>
      <Field label="Tax regime" htmlFor="profile-tax-regime">
        <Select value={draft.taxRegime} onValueChange={(value) => update("taxRegime", value as FinancialProfileDraft["taxRegime"])}>
          <SelectTrigger id="profile-tax-regime"><SelectValue /></SelectTrigger>
          <SelectContent>{CONFIGURABLE_TAX_REGIMES.map((regime) => <SelectItem key={regime} value={regime}>{regimeLabels[regime]}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <Field label="Menu prices are" htmlFor="profile-tax-mode">
        <Select value={draft.taxMode} onValueChange={(value) => update("taxMode", value as FinancialProfileDraft["taxMode"])}>
          <SelectTrigger id="profile-tax-mode"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="INCLUSIVE">Tax-inclusive</SelectItem><SelectItem value="EXCLUSIVE">Tax-exclusive</SelectItem></SelectContent>
        </Select>
      </Field>
      <Field label="Standard tax rate (%)" htmlFor="profile-tax-rate">
        <Input id="profile-tax-rate" type="number" min="0" max="100" step="0.01" value={draft.standardTaxRate} onChange={(event) => update("standardTaxRate", event.target.value)} />
      </Field>
      <Field label="Issuance policy" htmlFor="profile-issuance-policy">
        <Select value={draft.issuancePolicy} onValueChange={(value) => update("issuancePolicy", value as FinancialProfileDraft["issuancePolicy"])}>
          <SelectTrigger id="profile-issuance-policy"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ON_SUPPLY" disabled>{issuancePolicyLabel("ON_SUPPLY")}</SelectItem>
            <SelectItem value="ON_FINAL_SETTLEMENT">{issuancePolicyLabel("ON_FINAL_SETTLEMENT")}</SelectItem>
            <SelectItem value="MANUAL_AUTHORIZED" disabled>{issuancePolicyLabel("MANUAL_AUTHORIZED")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          On-supply and manual-authorized issuance workflows are not currently supported.
        </p>
      </Field>
      <Field label="Tax identifier type" htmlFor="profile-tax-identifier-type">
        <Select value={draft.taxIdentifierType || null} onValueChange={(value) => update("taxIdentifierType", (value ?? "") as FinancialProfileDraft["taxIdentifierType"])}>
          <SelectTrigger id="profile-tax-identifier-type"><SelectValue placeholder="None" /></SelectTrigger>
          <SelectContent><SelectItem value="ABN">ABN</SelectItem><SelectItem value="GSTIN">GSTIN</SelectItem><SelectItem value="OTHER">Other</SelectItem></SelectContent>
        </Select>
      </Field>
      <Field label="Tax identifier" htmlFor="profile-tax-identifier">
        <Input id="profile-tax-identifier" value={draft.taxIdentifier} onChange={(event) => update("taxIdentifier", event.target.value)} />
      </Field>
      <Field label="Supplier legal name" htmlFor="profile-legal-name">
        <Input id="profile-legal-name" value={draft.supplierLegalName} onChange={(event) => update("supplierLegalName", event.target.value)} />
      </Field>
      <Field label="Supplier trading name" htmlFor="profile-trading-name">
        <Input id="profile-trading-name" value={draft.supplierTradingName} onChange={(event) => update("supplierTradingName", event.target.value)} />
      </Field>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 sm:col-span-2">
        <div><Label htmlFor="profile-tax-registered">Registered for tax</Label><p className="text-xs text-muted-foreground">Provide a supported identifier when applicable.</p></div>
        <Switch id="profile-tax-registered" checked={draft.taxRegistered} onCheckedChange={(value) => update("taxRegistered", value)} />
      </div>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 sm:col-span-2">
        <div><Label htmlFor="profile-cash-rounding">Cash rounding</Label><p className="text-xs text-muted-foreground">The API permits only a 0.05 increment when enabled.</p></div>
        <Switch id="profile-cash-rounding" checked={draft.cashRoundingEnabled} onCheckedChange={(value) => update("cashRoundingEnabled", value)} />
      </div>
      {draft.cashRoundingEnabled && <Field label="Cash rounding increment" htmlFor="profile-rounding-increment"><Input id="profile-rounding-increment" type="number" step="0.05" value={draft.cashRoundingIncrement} onChange={(event) => update("cashRoundingIncrement", event.target.value)} /></Field>}
    </div>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return <div className="flex flex-col gap-2"><Label htmlFor={htmlFor}>{label}</Label>{children}</div>;
}

function ProfileSummary({ profile }: { profile: FinancialProfileVersion }) {
  const identifier = profile.taxIdentifier ? `${profile.taxIdentifierType ?? "Tax ID"}: ${profile.taxIdentifier}` : "Not provided";
  const values = [
    ["Version", String(profile.version)], ["Status", profile.retiredAt ? "Retired" : "Active"], ["Effective", new Intl.DateTimeFormat(profile.locale, { dateStyle: "medium", timeStyle: "short", timeZone: profile.timezone }).format(new Date(profile.effectiveAt))],
    ["Country", profile.country], ["Currency", profile.currency], ["Locale", profile.locale], ["Timezone", profile.timezone], ["Tax regime", profile.taxRegime], ["Tax mode", profile.taxMode], ["Standard rate", profile.standardTaxRate == null ? "Not set" : `${profile.standardTaxRate}%`], ["Tax registration", profile.taxRegistered ? "Registered" : "Not registered"], ["Tax identifier", identifier], ["Supplier legal name", profile.supplierLegalName ?? "Not provided"], ["Supplier trading name", profile.supplierTradingName ?? "Not provided"], ["Issuance policy", issuancePolicyLabel(profile.issuancePolicy)], ["Cash rounding", profile.cashRoundingEnabled ? `Enabled (${profile.cashRoundingIncrement ?? "0.05"})` : "Disabled"],
  ];
  return <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">{values.map(([term, detail]) => <div key={term}><dt className="text-xs text-muted-foreground">{term}</dt><dd className="break-words text-foreground">{detail}</dd></div>)}</dl>;
}

function ProfileHistory({ profiles, loading, error }: { profiles: FinancialProfileVersion[] | undefined; loading: boolean; error: boolean }) {
  return <div className="border-t border-border pt-4"><h3 className="text-sm font-medium text-foreground">Profile version history</h3>{loading ? <p className="mt-2 text-sm text-muted-foreground">Loading version history…</p> : error ? <p className="mt-2 text-sm text-destructive">Version history could not be loaded.</p> : profiles?.length ? <ul className="mt-2 divide-y divide-border rounded-lg border border-border">{profiles.map((profile) => <li key={profile.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm"><span>Version {profile.version} · {profile.country} · {profile.currency} · {profile.taxRegime} · {issuancePolicyLabel(profile.issuancePolicy)}</span><span className={profile.retiredAt ? "text-muted-foreground" : "font-medium text-primary"}>{profile.retiredAt ? "Retired" : "Active"}</span></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">No profile versions yet.</p>}</div>;
}
