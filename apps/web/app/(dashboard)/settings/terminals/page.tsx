"use client";

import { useEffect, useState } from "react";
import { SettingsTabs } from "@/components/settings/settings-tabs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useBranch } from "@/hooks/use-branch";
import { useCashDrawers } from "@/hooks/use-accounting";
import { usePosTerminals, useTerminalEnrollments, type PosTerminal } from "@/hooks/use-settings";
import { ApiError } from "@/lib/api";
import { toast } from "@/lib/toast";

const empty = { identifier: "", displayName: "", defaultCashDrawerId: "", isActive: true };

export default function PosTerminalsPage() {
  const { branchId } = useBranch();
  const terminals = usePosTerminals(branchId);
  const { data: drawers = [] } = useCashDrawers(branchId);
  const [draft, setDraft] = useState(empty);
  const [editing, setEditing] = useState<PosTerminal | null>(null);
  const [enrolling, setEnrolling] = useState<PosTerminal | null>(null);
  const fail = (error: unknown) => toast.error(error instanceof ApiError ? error.message : "Could not save terminal");
  const save = () => {
    const data = { displayName: draft.displayName.trim(), defaultCashDrawerId: draft.defaultCashDrawerId || null, isActive: draft.isActive };
    if (!data.displayName) return toast.error("Terminal name is required");
    if (editing) terminals.update.mutate({ id: editing.id, ...data }, { onSuccess: () => { toast.success("Terminal saved"); setEditing(null); setDraft(empty); }, onError: fail });
    else terminals.create.mutate({ identifier: draft.identifier.trim(), ...data }, { onSuccess: () => { toast.success("Terminal created"); setDraft(empty); }, onError: fail });
  };
  const startEdit = (terminal: PosTerminal) => { setEditing(terminal); setDraft({ identifier: terminal.identifier, displayName: terminal.displayName, defaultCashDrawerId: terminal.defaultCashDrawerId ?? "", isActive: terminal.isActive }); };
  return <div className="kitchnlive-management flex flex-col gap-6"><div><h1 className="text-[32px] font-semibold tracking-tight">POS Terminals</h1><p className="text-sm text-muted-foreground">Branch-scoped terminal identity and default cash drawer settings.</p></div><SettingsTabs />
    <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]"><Card className="p-6"><h2 className="mb-4 text-lg font-medium">Configured terminals</h2>{terminals.query.isLoading ? <Skeleton className="h-40" /> : terminals.query.isError ? <p className="text-sm text-destructive">Unable to load terminals. Check your Settings permission and branch access.</p> : terminals.query.data?.length ? <div className="flex flex-col gap-3">{terminals.query.data.map((terminal) => <div key={terminal.id} className="flex items-center justify-between gap-4 rounded-lg border p-4"><div><p className="font-medium">{terminal.displayName} {!terminal.isActive && <span className="text-sm text-muted-foreground">(inactive)</span>}</p><p className="font-mono text-xs text-muted-foreground">{terminal.identifier}</p><p className="text-sm text-muted-foreground">Default drawer: {terminal.defaultCashDrawer?.name ?? "None"}</p></div><div className="flex shrink-0 gap-2"><Button variant="outline" onClick={() => setEnrolling(terminal)} disabled={!terminal.isActive}>Workstations</Button><Button variant="outline" onClick={() => startEdit(terminal)}>Edit</Button></div></div>)}</div> : <p className="text-sm text-muted-foreground">No terminals are configured for this branch.</p>}</Card>
      <Card className="flex flex-col gap-4 p-6"><h2 className="text-lg font-medium">{editing ? "Edit terminal" : "Add terminal"}</h2>{!editing && <div className="flex flex-col gap-2"><Label htmlFor="terminal-id">Stable identifier</Label><Input id="terminal-id" value={draft.identifier} onChange={(e) => setDraft({ ...draft, identifier: e.target.value })} placeholder="pos-front-01" /><p className="text-xs text-muted-foreground">Letters, numbers, underscores, and hyphens only. This cannot be changed later.</p></div>}<div className="flex flex-col gap-2"><Label htmlFor="terminal-name">Display name</Label><Input id="terminal-name" value={draft.displayName} onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} /></div><div className="flex flex-col gap-2"><Label htmlFor="terminal-drawer">Default cash drawer</Label><select id="terminal-drawer" className="h-10 rounded-md border bg-background px-3" value={draft.defaultCashDrawerId} onChange={(e) => setDraft({ ...draft, defaultCashDrawerId: e.target.value })}><option value="">No default drawer</option>{drawers.map((drawer) => <option key={drawer.id} value={drawer.id}>{drawer.name}{drawer.activeShift ? " — open shift" : " — no open shift"}</option>)}</select></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.isActive} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} /> Active terminal</label><div className="flex gap-2"><Button onClick={save} disabled={terminals.create.isPending || terminals.update.isPending}>{editing ? "Save changes" : "Create terminal"}</Button>{editing && <Button variant="outline" onClick={() => { setEditing(null); setDraft(empty); }}>Cancel</Button>}</div></Card></div>{enrolling && <EnrollmentCard branchId={branchId} terminal={enrolling} onClose={() => setEnrolling(null)} />}</div>;
}

function EnrollmentCard({ branchId, terminal, onClose }: { branchId: string | null; terminal: PosTerminal; onClose: () => void }) {
  const enrollment = useTerminalEnrollments(branchId, terminal.id); const [label, setLabel] = useState(""); const [credential, setCredential] = useState<string | null>(null);
  useEffect(() => () => setCredential(null), []);
  const issue = () => enrollment.create.mutate({ workstationLabel: label || undefined }, { onSuccess: (data) => { setCredential(data.credential); toast.success("Enrollment credential created"); }, onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not enroll workstation") });
  const copyCredential = async () => {
    if (!credential) return;
    try {
      await navigator.clipboard.writeText(credential);
      toast.success("Enrollment credential copied");
    } catch {
      toast.error("Could not copy the credential. Copy it manually before dismissing.");
    }
  };
  const revoke = (id: string) => {
    if (!confirm("Revoke this workstation enrollment? The workstation will no longer be able to take cash payments.")) return;
    enrollment.revoke.mutate(id, {
      onSuccess: () => toast.success("Enrollment revoked"),
      onError: (error) => toast.error(error instanceof ApiError ? error.message : "Could not revoke workstation enrollment"),
    });
  };
  return <Card className="flex flex-col gap-4 p-6"><div className="flex items-center justify-between"><h2 className="text-lg font-medium">Workstation enrollments — {terminal.displayName}</h2><Button variant="outline" onClick={onClose}>Close</Button></div>{credential ? <div className="rounded-lg border border-primary bg-primary/5 p-4"><p className="font-medium">One-time credential</p><p className="mt-2 break-all font-mono text-sm">{credential}</p><p className="mt-2 text-sm text-muted-foreground">Copy this now. It is never shown again; losing it requires a new enrollment.</p><Button className="mt-3" onClick={copyCredential}>Copy credential</Button><Button className="ml-2 mt-3" variant="outline" onClick={() => setCredential(null)}>Dismiss</Button></div> : <div className="flex items-end gap-2"><div className="flex-1"><Label htmlFor="workstation-label">Workstation label (optional)</Label><Input id="workstation-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Front counter PC" /></div><Button disabled={enrollment.create.isPending} onClick={issue}>{enrollment.create.isPending ? "Creating…" : "Enroll workstation"}</Button></div>}<div className="flex flex-col gap-2">{enrollment.query.isLoading ? <Skeleton className="h-16" /> : enrollment.query.isError ? <p className="text-sm text-destructive">Unable to load enrollments. Check your Settings permission and branch access.</p> : enrollment.query.data?.length ? enrollment.query.data.map((row) => <div key={row.id} className="flex items-center justify-between rounded border p-3 text-sm"><span>{row.workstationLabel ?? "Unnamed workstation"}<span className="ml-2 text-muted-foreground">issued {new Date(row.issuedAt).toLocaleString()} {row.lastUsedAt ? `· used ${new Date(row.lastUsedAt).toLocaleString()}` : ""}</span></span>{row.revokedAt ? <span className="text-muted-foreground">Revoked</span> : <Button variant="destructive" size="sm" disabled={enrollment.revoke.isPending} onClick={() => revoke(row.id)}>{enrollment.revoke.isPending ? "Revoking…" : "Revoke"}</Button>}</div>) : <p className="text-sm text-muted-foreground">No workstations are enrolled for this terminal.</p>}</div></Card>;
}
