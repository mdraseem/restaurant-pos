"use client";

import { AlertTriangle, CheckCircle2, ExternalLink, PauseCircle, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchSelect } from "@/components/ui/search-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusNote, useNoteToast } from "@/components/ui/status-note";
import {
  useIntegrationActions,
  useIntegrationHub,
  type IntegrationConnection,
  type IntegrationProviderInfo,
} from "@/hooks/use-integration-hub";
import { ApiError } from "@/lib/api";
import { credentialsToSend, gatewaysForCountry } from "@/lib/payment-gateways";
import { countryOptions, withSavedOption } from "@/lib/regional-options";

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

function GatewayStatus({ connection }: { connection: IntegrationConnection }) {
  const [label, Icon, tone] =
    connection.status === "CONNECTED"
      ? (["Keys verified", CheckCircle2, "text-success"] as const)
      : connection.status === "DISABLED"
        ? (["Turned off", PauseCircle, "text-muted-foreground"] as const)
        : connection.status === "AUTH_EXPIRED"
          ? (["Keys not accepted", ShieldAlert, "text-destructive"] as const)
          : (["Not verified yet", AlertTriangle, "text-warning"] as const);
  const mode = connection.mode === "test" ? " · Test account" : connection.mode === "live" ? " · Live account" : "";
  return (
    <p className={`flex items-center gap-1.5 text-sm font-medium ${tone}`}>
      <Icon className="size-4 shrink-0" aria-hidden />
      {label}
      {mode}
    </p>
  );
}

function GatewayRow({ gateway, onSetUp }: { gateway: IntegrationProviderInfo; onSetUp: () => void }) {
  const { test, setEnabled, disconnect } = useIntegrationActions();
  const { note, clear, toast } = useNoteToast();
  const c = gateway.connection;
  const busy = test.isPending || setEnabled.isPending || disconnect.isPending;
  const onError = (e: unknown) => toast.error(errorText(e, "Something went wrong"));

  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="font-medium text-foreground">{gateway.name}</h3>
          <p className="text-sm text-muted-foreground">{gateway.description}</p>
        </div>
        {c ? (
          <GatewayStatus connection={c} />
        ) : (
          <Button size="sm" variant="outline" onClick={onSetUp} aria-label={`Set up ${gateway.name}`}>
            Set up
          </Button>
        )}
      </div>
      {c && (
        <>
          {c.lastError && c.enabled && !note && <p className="text-sm text-muted-foreground">{c.lastError}</p>}
          <StatusNote note={note} onClear={clear} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onSetUp} disabled={busy} aria-label={`Change ${gateway.name} keys`}>
              Change keys
            </Button>
            {c.enabled && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                aria-label={`Check ${gateway.name} keys`}
                onClick={() =>
                  test.mutate(gateway.key, {
                    onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
                    onError,
                  })
                }
              >
                {test.isPending ? "Checking…" : "Check keys"}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`Turn ${gateway.name} ${c.enabled ? "off" : "on"}`}
              onClick={() => setEnabled.mutate({ provider: gateway.key, enabled: !c.enabled }, { onSuccess: clear, onError })}
            >
              {c.enabled ? "Turn off" : "Turn on"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={busy}
              aria-label={`Remove ${gateway.name}`}
              onClick={() => {
                if (confirm(`Remove ${gateway.name}? Its saved keys are deleted from this POS.`)) {
                  disconnect.mutate(gateway.key, { onError });
                }
              }}
            >
              Remove
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

function GatewayDialog({ gateway, onClose }: { gateway: IntegrationProviderInfo; onClose: () => void }) {
  const { save, test } = useIntegrationActions();
  const { note, clear, toast } = useNoteToast();
  const c = gateway.connection;
  const [values, setValues] = useState<Record<string, string>>(c?.values ?? {});
  const set = (key: string, value: string) => setValues((old) => ({ ...old, [key]: value }));
  const busy = save.isPending || test.isPending;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    clear();
    try {
      await save.mutateAsync({
        provider: gateway.key,
        credentials: credentialsToSend(gateway.credentialFields, values),
      });
    } catch (err) {
      toast.error(errorText(err, "Could not save"));
      return;
    }
    // Saved. Whatever the check finds is shown on the gateway's row.
    if (c?.enabled !== false) await test.mutateAsync(gateway.key).catch(() => undefined);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {c ? "Change" : "Set up"} {gateway.name}
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Copy these from your {gateway.name} account. Secret keys are stored encrypted and never shown again.
        </p>
        {gateway.dashboardUrl && (
          <a
            href={gateway.dashboardUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-primary hover:underline"
          >
            Open {gateway.name}
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        )}
        <form onSubmit={submit} className="flex flex-col gap-4" autoComplete="off">
          {gateway.credentialFields.map((f) => {
            const id = `gateway-${f.key}`;
            const saved = f.secret && !!c?.credentialsSet[f.key];
            return (
              <div key={f.key} className="flex flex-col gap-1.5">
                <Label htmlFor={id}>
                  {f.label}
                  {f.required ? "" : " (optional)"}
                </Label>
                {f.options ? (
                  <Select
                    items={f.options}
                    value={values[f.key] ?? null}
                    onValueChange={(value: string | null) => value && set(f.key, value)}
                  >
                    <SelectTrigger id={id} className="w-full">
                      <SelectValue placeholder="Choose…" />
                    </SelectTrigger>
                    <SelectContent>
                      {f.options.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={id}
                    type={f.secret ? "password" : "text"}
                    autoComplete={f.secret ? "new-password" : "off"}
                    spellCheck={false}
                    maxLength={2000}
                    required={f.required && !saved}
                    placeholder={saved ? "Saved. Leave blank to keep it" : undefined}
                    aria-describedby={f.help ? `${id}-help` : undefined}
                    value={values[f.key] ?? ""}
                    onChange={(e) => set(f.key, e.target.value)}
                  />
                )}
                {f.help && (
                  <p id={`${id}-help`} className="text-xs text-muted-foreground">
                    {f.help}
                  </p>
                )}
              </div>
            );
          })}
          <StatusNote note={note} onClear={clear} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {save.isPending ? "Saving…" : test.isPending ? "Checking keys…" : "Save and check"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PaymentGatewaysCard({ country: savedCountry }: { country: string }) {
  const { data, isLoading, isError, error } = useIntegrationHub();
  const [chosenCountry, setCountry] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const country = chosenCountry ?? savedCountry;
  const all = data?.filter((p) => p.category === "PAYMENT") ?? [];
  const gateways = gatewaysForCountry(all, country);
  const current = all.find((p) => p.key === editing);

  return (
    <Card className="flex flex-col gap-4 p-6 lg:col-span-2">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="text-[18px] font-medium text-foreground">Payment gateways</h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            Save and check the API keys for the gateway you use. Checkout does not charge customers through a gateway yet,
            so keep taking card payments the way you do now.
          </p>
        </div>
        <div className="flex w-full flex-col gap-1.5 sm:w-64">
          <Label htmlFor="gateway-country">Show gateways for</Label>
          <SearchSelect
            id="gateway-country"
            value={country}
            onValueChange={setCountry}
            options={withSavedOption(countryOptions(), country)}
            searchPlaceholder="Search countries"
          />
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorText(error, "Could not load payment gateways")}
        </p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {gateways.map((g) => (
            <GatewayRow key={g.key} gateway={g} onSetUp={() => setEditing(g.key)} />
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Gateways change where they operate, so confirm yours supports your business before you sign up.
      </p>

      {current && <GatewayDialog key={current.key} gateway={current} onClose={() => setEditing(null)} />}
    </Card>
  );
}
