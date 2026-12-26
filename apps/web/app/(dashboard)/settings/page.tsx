"use client";

import { ImagePlus, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useReducer, useRef, useState } from "react";
import { FinancialProfileOperations } from "@/lib/financial-profile-operations";
import { toast } from "@/lib/toast";
import {
  RESTAURANT_NAME_MAX_LENGTH,
  TAX_REGIME_PRESETS,
  TAX_REGIMES,
  type TaxMode,
  type TaxRegime,
} from "@nodedr-restaurant/types";
import { KioskCard } from "@/components/settings/kiosk-card";
import { FinancialProfileCard } from "@/components/settings/financial-profile-card";
import { PrinterDiagnosticsCard } from "@/components/settings/printer-diagnostics-card";
import { SettingsTabs } from "@/components/settings/settings-tabs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchSelect } from "@/components/ui/search-select";
import { StatusNote, useNoteToast } from "@/components/ui/status-note";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useBranch } from "@/hooks/use-branch";
import { useNotificationMute } from "@/hooks/use-notification-mute";
import { useTaxProfiles } from "@/hooks/use-tax-profiles";
import {
  useSettings,
  useUpdateBranchSettings,
  useUpdateRestaurantSettings,
  useUploadRestaurantLogo,
  type BranchSettings,
  type RestaurantSettings,
} from "@/hooks/use-settings";
import { ApiError } from "@/lib/api";
import { branchSettingsUpdatePayload, legacyTaxEligibility } from "@/lib/financial-profile-presentation";
import { countryOptions, currencyOptions, timezoneOptions, withSavedOption } from "@/lib/regional-options";
import { SETTINGS_SECTIONS, settingsSectionFrom, settingsSectionHref } from "@/lib/settings-sections";

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <GeneralSettings />
    </Suspense>
  );
}

function GeneralSettings() {
  const section = settingsSectionFrom(useSearchParams().get("section"));
  const [profileOperations] = useState(() => new FinancialProfileOperations());
  const [, refreshProfileOperations] = useReducer((value: number) => value + 1, 0);
  const { branchId } = useBranch();
  const { data, isLoading, isFetching, isError } = useSettings(branchId);
  const currencyAuthorityStatus = isError
    ? "UNAVAILABLE"
    : isFetching
      ? "REFRESHING"
      : typeof data?.restaurant.currency === "string" && data.restaurant.currency.trim()
        ? "READY"
        : "UNAVAILABLE";

  return (
    <div className="kitchnlive-management flex flex-col gap-6">
      <div>
        <h1 className="text-[32px] font-semibold tracking-tight text-foreground">Settings</h1>
        <p className="text-sm text-muted-foreground">Restaurant, branch, and staff configuration</p>
      </div>

      <SettingsTabs />

      <Tabs
        value={section}
        onValueChange={(value) =>
          window.history.replaceState(null, "", settingsSectionHref(settingsSectionFrom(value)))
        }
        // Hide the old panel at once rather than waiting for a transition frame.
        className="gap-6 *:inert:hidden"
      >
        <TabsList aria-label="General settings sections" className="flex-wrap justify-start group-data-horizontal/tabs:h-auto group-data-horizontal/tabs:overflow-visible">
          {SETTINGS_SECTIONS.map(({ id, label }) => (
            <TabsTrigger key={id} value={id} className="h-8 flex-none px-3">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        {section !== "device" && isError && !data ? (
          <Card className="p-6" role="alert">
            <p className="text-sm text-destructive">Financial configuration is unavailable because saved restaurant settings could not be loaded. Reload Settings before editing or creating financial settings.</p>
          </Card>
        ) : section !== "device" && (isLoading || !data) ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-72 rounded-xl" />
          </div>
        ) : null}

        {data && (
          <GeneralSettingsForm
            key={`${data.restaurant.id}-${data.branch.id}`}
            restaurant={data.restaurant}
            branch={data.branch}
            branchId={branchId}
            profileOperations={profileOperations}
            refreshProfileOperations={refreshProfileOperations}
            currencyAuthorityStatus={currencyAuthorityStatus}
          />
        )}

        {data && (
          <TabsContent value="online" keepMounted>
            <div className="flex flex-col gap-6">
              <OnlineOrdersCard key={data.branch.id} branchId={branchId} branch={data.branch} />
              <OnlineMinimumCard key={data.restaurant.id} branchId={branchId} restaurant={data.restaurant} />
              <KioskCard key={`kiosk-${data.branch.id}`} branchId={branchId} branch={data.branch} />
            </div>
          </TabsContent>
        )}

        <TabsContent value="device" keepMounted>
          <div className="flex flex-col gap-6">
            <NotificationSettingsCard />
            <PrinterDiagnosticsCard />
          </div>
        </TabsContent>
      </Tabs>

      <p className="text-xs text-muted-foreground">
        Nodedr OrderRestro is free software under the GNU AGPL-3.0. The source code of the version
        you are using is available to every user of this service at{" "}
        <a
          className="underline"
          href="https://github.com/Raktim94/nodedr-restaurant-pos"
          target="_blank"
          rel="noopener noreferrer"
        >
          github.com/Raktim94/nodedr-restaurant-pos
        </a>
        .
      </p>
    </div>
  );
}

function OnlineOrdersCard({
  branchId,
  branch,
}: {
  branchId: string | null;
  branch: { autoConfirmOrders: boolean; autoConfirmReservations: boolean };
}) {
  const update = useUpdateBranchSettings(branchId);
  const save = (dto: { autoConfirmOrders?: boolean; autoConfirmReservations?: boolean }) =>
    update.mutate(dto, {
      onSuccess: () => toast.success("Saved"),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save"),
    });

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div>
        <h2 className="text-[18px] font-medium text-foreground">Online orders &amp; table bookings</h2>
        <p className="text-sm text-muted-foreground">
          Choose whether orders and bookings from your website are accepted automatically or wait for
          you to accept them. You can always cancel an order or booking from its window.
        </p>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-4">
        <div className="flex flex-col gap-0.5">
          <Label htmlFor="auto-confirm-orders">Auto-confirm online orders</Label>
          <p className="text-xs text-muted-foreground">
            Off = each new order rings, then waits for you to Accept or Reject before it reaches the
            kitchen. On = sent to the kitchen straight away.
          </p>
        </div>
        <Switch
          id="auto-confirm-orders"
          checked={branch.autoConfirmOrders}
          disabled={update.isPending}
          onCheckedChange={(v) => save({ autoConfirmOrders: v })}
        />
      </div>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-4">
        <div className="flex flex-col gap-0.5">
          <Label htmlFor="auto-confirm-bookings">Auto-confirm table bookings</Label>
          <p className="text-xs text-muted-foreground">
            Off = new bookings wait for you to Accept. On = confirmed automatically.
          </p>
        </div>
        <Switch
          id="auto-confirm-bookings"
          checked={branch.autoConfirmReservations}
          disabled={update.isPending}
          onCheckedChange={(v) => save({ autoConfirmReservations: v })}
        />
      </div>
    </Card>
  );
}

// Saves only the fields a section owns, with that section's own result message.
function useRestaurantSectionSave(branchId: string | null) {
  const update = useUpdateRestaurantSettings(branchId);
  const { note, clear, toast: noteToast } = useNoteToast();
  const save = (dto: Parameters<typeof update.mutate>[0], done: string) =>
    update.mutate(dto, {
      onSuccess: () => noteToast.success(done),
      onError: (err) => noteToast.error(err instanceof ApiError ? err.message : "Could not save"),
    });
  return { save, isPending: update.isPending, note, clear };
}

function OnlineMinimumCard({
  branchId,
  restaurant,
}: {
  branchId: string | null;
  restaurant: RestaurantSettings;
}) {
  const [onlineMinOrder, setOnlineMinOrder] = useState(String(Number(restaurant.onlineMinOrderAmount ?? 0)));
  const persistedCurrency = restaurant.currency;
  const { save, isPending, note, clear } = useRestaurantSectionSave(branchId);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    save({ onlineMinOrderAmount: Math.max(Number(onlineMinOrder) || 0, 0) }, "Minimum online order saved");
  };

  return (
    <Card className="flex flex-col gap-4 p-6">
      <h2 className="text-[18px] font-medium text-foreground">Minimum online order</h2>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="r-online-min">Smallest online order accepted ({persistedCurrency}, 0 = no minimum)</Label>
          <Input
            id="r-online-min"
            type="number"
            min="0"
            step="1"
            value={onlineMinOrder}
            onChange={(e) => setOnlineMinOrder(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Orders from your website or the API below this amount are refused. Marketplace orders (Zomato, Swiggy)
            and table QR orders are not affected.
          </p>
        </div>
        <StatusNote note={note} onClear={clear} />
        <Button type="submit" disabled={isPending} className="self-start">
          {isPending ? "Saving…" : "Save minimum"}
        </Button>
      </form>
    </Card>
  );
}

function NotificationSettingsCard() {
  const [muted, toggleMuted] = useNotificationMute();

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div>
        <h2 className="text-[18px] font-medium text-foreground">Notifications</h2>
        <p className="text-sm text-muted-foreground">
          New orders, table reservations, and kitchen tickets on this device.
        </p>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-4">
        <div className="flex flex-col gap-0.5">
          <Label htmlFor="notification-sound">Notification sound</Label>
          <p className="text-xs text-muted-foreground">
            Plays a chime for new orders, reservations, and kitchen display
            tickets. This only affects this device/browser — mute the
            kitchen display separately from the office if needed.
          </p>
        </div>
        <Switch
          id="notification-sound"
          checked={!muted}
          onCheckedChange={() => toggleMuted()}
        />
      </div>
    </Card>
  );
}

function GeneralSettingsForm({
  restaurant,
  branch,
  branchId,
  profileOperations,
  refreshProfileOperations,
  currencyAuthorityStatus,
}: {
  restaurant: RestaurantSettings;
  branch: BranchSettings;
  branchId: string | null;
  profileOperations: FinancialProfileOperations;
  refreshProfileOperations: () => void;
  currencyAuthorityStatus: "READY" | "REFRESHING" | "UNAVAILABLE";
}) {
  const [name, setName] = useState(restaurant.name);
  const [legalName, setLegalName] = useState(restaurant.legalName ?? "");
  const [logoUrl, setLogoUrl] = useState<string | null>(restaurant.logoUrl);
  const [currency, setCurrency] = useState(restaurant.currency);
  const persistedCurrency = restaurant.currency;
  const [timezone, setTimezone] = useState(restaurant.timezone);
  const [defaultCountry, setDefaultCountry] = useState(restaurant.defaultCountry ?? "");
  const [upiVpa, setUpiVpa] = useState(restaurant.upiVpa ?? "");
  const [upiPayeeName, setUpiPayeeName] = useState(restaurant.upiPayeeName ?? "");
  const [loyaltyPointValue, setLoyaltyPointValue] = useState(restaurant.loyaltyPointValue);
  const [loyaltyEarnPerCurrency, setLoyaltyEarnPerCurrency] = useState(
    String(restaurant.loyaltyEarnPerCurrency),
  );
  const [referralEnabled, setReferralEnabled] = useState(!!restaurant.referralEnabled);
  const [referralSharerPoints, setReferralSharerPoints] = useState(String(restaurant.referralSharerPoints ?? 15));
  const [referralReferredPoints, setReferralReferredPoints] = useState(String(restaurant.referralReferredPoints ?? 10));
  const [referralMinPurchase, setReferralMinPurchase] = useState(String(Number(restaurant.referralMinPurchase ?? 200)));
  const [maxDiscount, setMaxDiscount] = useState(String(Number(restaurant.maxManualDiscountPercent ?? 100)));
  const [requireReason, setRequireReason] = useState(!!restaurant.requireDiscountReason);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const uploadLogo = useUploadRestaurantLogo();

  const [branchName, setBranchName] = useState(branch.name);
  const [address, setAddress] = useState(branch.address ?? "");
  const [phone, setPhone] = useState(branch.phone ?? "");
  const legacyTaxDraftRef = useRef(legacyTaxSettingsFromBranch(branch));

  const updateRestaurant = useUpdateRestaurantSettings(branchId);
  const profileCurrencyAuthorityStatus = updateRestaurant.isPending ? "REFRESHING" : currencyAuthorityStatus;
  const { note: saveNote, clear: clearSaveNote, toast: saveToast } = useNoteToast();
  const upiSave = useRestaurantSectionSave(branchId);
  const salesSave = useRestaurantSectionSave(branchId);
  const updateBranch = useUpdateBranchSettings(branchId);
  const branchNote = useNoteToast();
  const updateLegacyTax = useUpdateBranchSettings(branchId);
  const legacyTaxNote = useNoteToast();
  const profiles = useTaxProfiles(branchId);
  const operationBranchId = branchId ?? "";
  const profileNotice = profileOperations.getNotice(operationBranchId);
  const eligibility = legacyTaxEligibility({
    querySuccess: profiles.current.isSuccess,
    queryError: profiles.current.isError,
    queryFetching: profiles.current.isFetching,
    hasActiveProfile: !!profiles.current.data?.profile,
    creationPending: profiles.create.isPending || profileOperations.isPending(operationBranchId),
    unresolvedOperation: !!profileOperations.get(operationBranchId),
    refreshRequired: profileNotice?.kind === "refreshing"
      || profileNotice?.kind === "refresh-failed"
      || profileNotice?.kind === "refresh-required"
      || !!profileNotice?.refreshPending
      || ((profileNotice?.kind === "revision-conflict" || profileNotice?.kind === "operation-conflict") && !!profileNotice.refreshFailed),
  });
  const legacyTaxEditable = eligibility === "EDITABLE";

  const onSubmitRestaurant = (e: React.FormEvent) => {
    e.preventDefault();
    updateRestaurant.mutate(
      {
        name,
        legalName: legalName.trim() || null,
        logoUrl,
        currency,
        timezone,
        defaultCountry: defaultCountry || null,
      },
      {
        onSuccess: () => saveToast.success("Restaurant details saved"),
        onError: (err) => saveToast.error(err instanceof ApiError ? err.message : "Could not save"),
      },
    );
  };

  const onSubmitUpi = (e: React.FormEvent) => {
    e.preventDefault();
    upiSave.save(
      { upiVpa: upiVpa.trim() || null, upiPayeeName: upiPayeeName.trim() || null },
      "UPI details saved",
    );
  };

  const onSubmitSales = (e: React.FormEvent) => {
    e.preventDefault();
    salesSave.save(
      {
        loyaltyPointValue: Number(loyaltyPointValue) || 0,
        loyaltyEarnPerCurrency: Number(loyaltyEarnPerCurrency) || 1,
        referralEnabled,
        referralSharerPoints: Math.max(Math.floor(Number(referralSharerPoints) || 0), 0),
        referralReferredPoints: Math.max(Math.floor(Number(referralReferredPoints) || 0), 0),
        referralMinPurchase: Math.max(Number(referralMinPurchase) || 0, 0),
        maxManualDiscountPercent: Math.min(Math.max(Number(maxDiscount) || 0, 0), 100),
        requireDiscountReason: requireReason,
      },
      "Sales and loyalty settings saved",
    );
  };

  const onSubmitBranch = (e: React.FormEvent) => {
    e.preventDefault();
    updateBranch.mutate(
      { name: branchName, address: address.trim() || null, phone: phone.trim() || null },
      {
        onSuccess: () => branchNote.toast.success("Branch details saved"),
        onError: (err) => branchNote.toast.error(err instanceof ApiError ? err.message : "Could not save"),
      },
    );
  };

  const onSubmitLegacyTax = (e: React.FormEvent) => {
    e.preventDefault();
    if (!legacyTaxEditable) return;
    updateLegacyTax.mutate(
      branchSettingsUpdatePayload(
        { ...legacyTaxDraftRef.current },
        legacyTaxEditable,
      ),
      {
        onSuccess: () => legacyTaxNote.toast.success("Tax settings saved"),
        onError: (err) => legacyTaxNote.toast.error(err instanceof ApiError ? err.message : "Could not save"),
      },
    );
  };

  return (
    <>
      <TabsContent value="restaurant" keepMounted>
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <Card className="flex flex-col gap-4 p-6">
            <h2 className="text-[18px] font-medium text-foreground">Restaurant</h2>
            <form onSubmit={onSubmitRestaurant} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label>Logo</Label>
                <div className="flex items-center gap-4">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      uploadLogo.mutate(file, {
                        onSuccess: (res) => setLogoUrl(res.url),
                        onError: (err) =>
                          toast.error(err instanceof ApiError ? err.message : "Could not upload logo"),
                      });
                    }}
                  />
                  {logoUrl ? (
                    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-border bg-secondary">
                      {/* eslint-disable-next-line @next/next/no-img-element -- uploaded asset served from the backend, not a Next-optimizable remote source */}
                      <img src={logoUrl} alt="" className="h-full w-full object-contain" />
                      <button
                        type="button"
                        onClick={() => {
                          setLogoUrl(null);
                          if (logoInputRef.current) logoInputRef.current.value = "";
                        }}
                        className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-background/80 text-foreground"
                        aria-label="Remove logo"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      disabled={uploadLogo.isPending}
                      className="flex h-16 w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-muted-foreground hover:border-primary hover:text-primary"
                    >
                      <ImagePlus className="h-4 w-4" />
                      <span className="text-[10px]">
                        {uploadLogo.isPending ? "Uploading…" : "Upload"}
                      </span>
                    </button>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Shows in the app sidebar and login screen instead of the Kitchnlive POS wordmark.
                    Square, at least 256×256px, PNG with a transparent background works best.
                  </p>
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="r-name">Name</Label>
                <Input
                  id="r-name"
                  value={name}
                  onChange={(e) => setName(e.target.value.slice(0, RESTAURANT_NAME_MAX_LENGTH))}
                  maxLength={RESTAURANT_NAME_MAX_LENGTH}
                  required
                />
                <p className="text-right text-xs text-muted-foreground">
                  {name.length}/{RESTAURANT_NAME_MAX_LENGTH}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="r-legal">Legal name</Label>
                <Input id="r-legal" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="r-country">Default country</Label>
                  <SearchSelect
                    id="r-country"
                    value={defaultCountry}
                    onValueChange={setDefaultCountry}
                    options={withSavedOption(countryOptions(), defaultCountry)}
                    placeholder="Choose a country"
                    searchPlaceholder="Search countries"
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="r-currency">Currency</Label>
                  <SearchSelect
                    id="r-currency"
                    value={currency}
                    onValueChange={setCurrency}
                    options={withSavedOption(currencyOptions(), currency)}
                    searchPlaceholder="Search currencies"
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="r-timezone">Timezone</Label>
                  <SearchSelect
                    id="r-timezone"
                    value={timezone}
                    onValueChange={setTimezone}
                    options={withSavedOption(timezoneOptions(), timezone)}
                    searchPlaceholder="Search timezones"
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Choose your currency before adding menu items. It can&apos;t be changed once prices, orders or
                payments exist, because saved amounts are not converted.
              </p>

              <StatusNote note={saveNote} onClear={clearSaveNote} />
              <Button type="submit" disabled={updateRestaurant.isPending} className="self-start">
                {updateRestaurant.isPending ? "Saving…" : "Save restaurant"}
              </Button>
            </form>
          </Card>

          <Card className="flex flex-col gap-4 p-6">
            <h2 className="text-[18px] font-medium text-foreground">This branch</h2>
            <form onSubmit={onSubmitBranch} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="b-name">Branch name</Label>
                <Input id="b-name" value={branchName} onChange={(e) => setBranchName(e.target.value)} required />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="b-address">Address</Label>
                <Input id="b-address" value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="b-phone">Phone</Label>
                <Input id="b-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
              <StatusNote note={branchNote.note} onClear={branchNote.clear} />
              <Button type="submit" disabled={updateBranch.isPending} className="self-start">
                {updateBranch.isPending ? "Saving…" : "Save branch"}
              </Button>
            </form>
          </Card>
        </div>
      </TabsContent>

      <TabsContent value="payments" keepMounted>
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <FinancialProfileCard branchId={branchId} restaurant={restaurant} profiles={profiles} operations={profileOperations} refreshOperations={refreshProfileOperations} currencyAuthorityStatus={profileCurrencyAuthorityStatus} />

          <Card className="flex flex-col gap-4 p-6">
            <h2 className="text-[18px] font-medium text-foreground">UPI payments</h2>
            <form onSubmit={onSubmitUpi} className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="r-upi">UPI id (for QR payments)</Label>
                  <Input
                    id="r-upi"
                    value={upiVpa}
                    onChange={(e) => setUpiVpa(e.target.value)}
                    placeholder="yourshop@okbank"
                    autoComplete="off"
                  />
                  <p className="text-xs text-muted-foreground">
                    Shown as a scannable QR at checkout and on the customer display, with the exact bill amount filled in.
                  </p>
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="r-upi-name">UPI payee name</Label>
                  <Input
                    id="r-upi-name"
                    value={upiPayeeName}
                    onChange={(e) => setUpiPayeeName(e.target.value)}
                    placeholder={restaurant.name}
                    maxLength={60}
                  />
                </div>
              </div>
              <StatusNote note={upiSave.note} onClear={upiSave.clear} />
              <Button type="submit" disabled={upiSave.isPending} className="self-start">
                {upiSave.isPending ? "Saving…" : "Save UPI"}
              </Button>
            </form>
          </Card>

          <Card className="flex flex-col gap-4 p-6">
            <div>
              <h2 className="text-[18px] font-medium text-foreground">Legacy fallback tax settings</h2>
              <p className="text-xs text-muted-foreground">{legacyTaxLockMessage(eligibility)}</p>
            </div>
            {legacyTaxEditable ? (
              <form onSubmit={onSubmitLegacyTax} className="flex flex-col gap-4">
                <LegacyTaxSettingsEditor branch={branch} draftRef={legacyTaxDraftRef} />
                <Button type="submit" disabled={updateLegacyTax.isPending} className="self-start">
                  {updateLegacyTax.isPending ? "Saving…" : "Save tax settings"}
                </Button>
              </form>
            ) : (
              <div className="flex flex-col gap-2">
                <Label htmlFor="b-gst">GST number (legacy)</Label>
                <Input id="b-gst" value={branch.gstNumber ?? ""} readOnly aria-readonly="true" />
              </div>
            )}
            <StatusNote note={legacyTaxNote.note} onClear={legacyTaxNote.clear} />
          </Card>
        </div>
      </TabsContent>

      <TabsContent value="sales" keepMounted>
        <form onSubmit={onSubmitSales} className="flex flex-col gap-6">
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            <Card className="flex flex-col gap-4 p-6">
              <div>
                <h2 className="text-[18px] font-medium text-foreground">Loyalty program</h2>
                <p className="text-xs text-muted-foreground">
                  How customers earn and redeem points at checkout.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="r-loyalty-earn">Earn 1 point per</Label>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">{persistedCurrency}</span>
                    <Input
                      id="r-loyalty-earn"
                      type="number"
                      min="1"
                      step="1"
                      value={loyaltyEarnPerCurrency}
                      onChange={(e) => setLoyaltyEarnPerCurrency(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="r-loyalty-value">1 point redeems for</Label>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">{persistedCurrency}</span>
                    <Input
                      id="r-loyalty-value"
                      type="number"
                      min="0"
                      step="0.01"
                      value={loyaltyPointValue}
                      onChange={(e) => setLoyaltyPointValue(e.target.value)}
                      required
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-medium text-foreground">Referral rewards</h3>
                    <p className="text-xs text-muted-foreground">
                      Customers share a dish or their personal link. Points are paid only after the new customer&apos;s
                      first purchase is paid. Points are worth the &ldquo;1 point redeems for&rdquo; amount above
                      (for 100 points = {persistedCurrency} 10, enter 0.10).
                    </p>
                  </div>
                  <Switch
                    id="r-referral-enabled"
                    aria-label="Enable referral rewards"
                    checked={referralEnabled}
                    onCheckedChange={setReferralEnabled}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="r-referral-sharer">Points for the customer who shares</Label>
                    <Input
                      id="r-referral-sharer"
                      type="number"
                      min="0"
                      step="1"
                      disabled={!referralEnabled}
                      value={referralSharerPoints}
                      onChange={(e) => setReferralSharerPoints(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="r-referral-referred">Points for the new customer</Label>
                    <Input
                      id="r-referral-referred"
                      type="number"
                      min="0"
                      step="1"
                      disabled={!referralEnabled}
                      value={referralReferredPoints}
                      onChange={(e) => setReferralReferredPoints(e.target.value)}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="r-referral-min">Minimum food value of the first order for rewards ({persistedCurrency})</Label>
                  <Input
                    id="r-referral-min"
                    type="number"
                    min="0"
                    step="1"
                    disabled={!referralEnabled}
                    value={referralMinPurchase}
                    onChange={(e) => setReferralMinPurchase(e.target.value)}
                  />
                </div>
              </div>
            </Card>

            <Card className="flex flex-col gap-4 p-6">
              <h2 className="text-[18px] font-medium text-foreground">Discounts</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="r-max-discount">Highest cashier discount (%)</Label>
                  <Input
                    id="r-max-discount"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={maxDiscount}
                    onChange={(e) => setMaxDiscount(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    100 means no limit. Owners, administrators and roles with “Discount Above the Cashier Limit” can go higher.
                  </p>
                </div>
                <label className="flex items-start gap-2 text-sm sm:pt-7">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={requireReason}
                    onChange={(e) => setRequireReason(e.target.checked)}
                  />
                  Require a reason for every discount
                </label>
              </div>
            </Card>
          </div>
          <StatusNote note={salesSave.note} onClear={salesSave.clear} />
          <Button type="submit" disabled={salesSave.isPending} className="self-start">
            {salesSave.isPending ? "Saving…" : "Save sales & loyalty"}
          </Button>
        </form>
      </TabsContent>
    </>
  );
}

interface LegacyTaxSettingsDraft {
  gstNumber: string;
  country: string;
  taxRegime: TaxRegime;
  taxMode: TaxMode;
  taxLabel: string;
  taxId: string;
}

function legacyTaxSettingsFromBranch(branch: BranchSettings): LegacyTaxSettingsDraft {
  return {
    gstNumber: branch.gstNumber ?? "",
    country: branch.country,
    taxRegime: branch.taxRegime,
    taxMode: branch.taxMode,
    taxLabel: branch.taxLabel ?? "",
    taxId: branch.taxId ?? "",
  };
}

function LegacyTaxSettingsEditor({
  branch,
  draftRef,
}: {
  branch: BranchSettings;
  draftRef: React.MutableRefObject<LegacyTaxSettingsDraft>;
}) {
  const persistedDraft = useRef(legacyTaxSettingsFromBranch(branch));
  const [draft, setDraft] = useState(() => legacyTaxSettingsFromBranch(branch));
  const preset = TAX_REGIME_PRESETS[draft.taxRegime];
  useEffect(() => {
    persistedDraft.current = legacyTaxSettingsFromBranch(branch);
  }, [branch]);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft, draftRef]);
  useEffect(() => () => {
    draftRef.current = persistedDraft.current;
  }, [draftRef]);

  const update = (change: Partial<LegacyTaxSettingsDraft>) => {
    const next = { ...draft, ...change };
    draftRef.current = next;
    setDraft(next);
  };
  const onRegimeChange = (value: TaxRegime | null) => {
    if (!value) return;
    update({ taxRegime: value, taxMode: TAX_REGIME_PRESETS[value].defaultMode, country: TAX_REGIME_PRESETS[value].defaultCountry });
  };

  return (
    <>
      <p className="text-xs text-muted-foreground">Picks how menu prices and receipts handle tax for this branch.</p>
      <div className="flex flex-col gap-2">
        <Label htmlFor="b-gst">GST number (legacy)</Label>
        <Input id="b-gst" value={draft.gstNumber} onChange={(e) => update({ gstNumber: e.target.value })} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="b-tax-regime">Region / regime</Label>
          <Select value={draft.taxRegime} onValueChange={onRegimeChange}>
            <SelectTrigger id="b-tax-regime"><SelectValue /></SelectTrigger>
            <SelectContent>{TAX_REGIMES.map((regime) => <SelectItem key={regime} value={regime}>{TAX_REGIME_PRESETS[regime].displayName}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="b-tax-mode">Menu prices are</Label>
          <Select value={draft.taxMode} onValueChange={(value) => update({ taxMode: value as TaxMode })}>
            <SelectTrigger id="b-tax-mode"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="INCLUSIVE">Tax-inclusive</SelectItem><SelectItem value="EXCLUSIVE">Tax-exclusive (tax added at checkout)</SelectItem></SelectContent>
          </Select>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{preset.exampleRates} — set the exact rate per menu item under Menu.</p>
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="b-country">Country</Label>
          <SearchSelect id="b-country" value={draft.country} onValueChange={(country) => update({ country })} options={withSavedOption(countryOptions(), draft.country)} searchPlaceholder="Search countries" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="b-tax-id">{TAX_REGIME_PRESETS[draft.taxRegime].taxIdLabel}</Label>
          <Input id="b-tax-id" value={draft.taxId} onChange={(e) => update({ taxId: e.target.value })} />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="b-tax-label">Receipt label override (optional)</Label>
        <Input id="b-tax-label" value={draft.taxLabel} onChange={(e) => update({ taxLabel: e.target.value })} placeholder={preset.taxLabel} />
      </div>
    </>
  );
}

function legacyTaxLockMessage(eligibility: ReturnType<typeof legacyTaxEligibility>): string {
  switch (eligibility) {
    case "ACTIVE_PROFILE": return "An active financial profile controls new transactions. These legacy settings remain read-only for unsnapshotted historical orders and are not submitted with branch changes.";
    case "LOADING": return "Loading financial configuration. Legacy tax fields remain locked until the current state is confirmed.";
    case "REFRESHING": return "Refreshing authoritative financial configuration. Legacy tax fields remain locked during refresh.";
    case "UNAVAILABLE": return "Financial configuration is unavailable. Legacy tax fields remain locked.";
    case "CREATION_PENDING": return "Financial profile creation is pending. Legacy tax fields remain locked.";
    case "UNRESOLVED_OPERATION": return "A financial profile operation has an unresolved outcome. Retry or resolve it before editing legacy tax settings.";
    case "REFRESH_REQUIRED": return "Refresh the authoritative financial configuration before editing legacy tax settings.";
    case "EDITABLE": return "No active financial profile is confirmed. Legacy branch tax settings are available as the fallback for unsnapshotted orders.";
  }
}
