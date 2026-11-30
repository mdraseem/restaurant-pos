"use client";

import Link from "next/link";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { useEffect, useMemo } from "react";
import type { CSSProperties, ComponentType } from "react";
import { Activity, AlertTriangle, ChefHat, CircleDollarSign, ClipboardList, CreditCard, Flame, Radio, ReceiptText, RefreshCw, TrendingUp, UtensilsCrossed } from "lucide-react";
import { QuickActions } from "@/components/dashboard/quick-actions";
import { RestaurantScenePreview } from "@/components/restaurant-scene/restaurant-scene-preview";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBranch } from "@/hooks/use-branch";
import { useDashboardSummary, useDashboardTrends } from "@/hooks/use-dashboard";
import { useDisplaySettings } from "@/hooks/use-settings";
import { dashboardConnectionCopy, formatDashboardCurrency } from "@/lib/dashboard-preview";
import { useRealtimeState } from "@/lib/realtime-status";
import { cn } from "@/lib/utils";

const HUD_STYLE = {
  "--hud-page": "#07111f",
  "--hud-surface": "#0b1829",
  "--hud-surface-strong": "#10243b",
  "--hud-line": "rgb(103 232 249 / 0.18)",
  "--hud-text": "#e5f4ff",
  "--hud-muted": "#92a9bb",
  "--hud-cyan": "#67e8f9",
  "--hud-emerald": "#6ee7b7",
  "--hud-amber": "#fcd34d",
  "--hud-coral": "#fb7185",
} as CSSProperties;

type Tone = "cyan" | "success" | "warning" | "critical";

function AnimatedMetric({ value, formatter }: { value: number; formatter: (value: number) => string }) {
  const reducedMotion = useReducedMotion();
  const motionValue = useMotionValue(0);
  const displayed = useTransform(motionValue, formatter);

  useEffect(() => {
    if (reducedMotion) {
      motionValue.set(value);
      return;
    }
    const controls = animate(motionValue, value, { duration: 0.35, ease: [0.22, 1, 0.36, 1] });
    return () => controls.stop();
  }, [motionValue, reducedMotion, value]);

  return <motion.span>{displayed}</motion.span>;
}

function toneClass(tone: Tone) {
  return {
    cyan: "border-cyan-300/20 bg-cyan-300/10 text-cyan-100",
    success: "border-emerald-300/20 bg-emerald-300/10 text-emerald-100",
    warning: "border-amber-300/20 bg-amber-300/10 text-amber-100",
    critical: "border-rose-300/20 bg-rose-300/10 text-rose-100",
  }[tone];
}

function MetricCard({ label, value, icon: Icon, tone = "cyan", href, formatter }: { label: string; value: number; icon: ComponentType<{ className?: string }>; tone?: Tone; href: string; formatter: (value: number) => string }) {
  return <Link href={href} className="group rounded-xl border border-[var(--hud-line)] bg-[color:var(--hud-surface)] p-3 text-[color:var(--hud-text)] shadow-[0_16px_40px_-28px_rgba(34,211,238,.8)] transition duration-200 hover:-translate-y-0.5 hover:border-cyan-200/45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200 motion-reduce:transition-none">
    <div className="flex items-start justify-between gap-3"><p className="text-sm font-medium text-[color:var(--hud-muted)]">{label}</p><span className={cn("grid size-9 place-items-center rounded-xl border", toneClass(tone))}><Icon className="size-4" /></span></div>
    <p className="mt-3 text-xl font-semibold tracking-tight tabular-nums"><AnimatedMetric value={value} formatter={formatter} /></p>
  </Link>;
}

function Panel({ title, eyebrow, icon: Icon, action, children, className }: { title: string; eyebrow?: string; icon?: ComponentType<{ className?: string }>; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={cn("rounded-2xl border border-[var(--hud-line)] bg-[color:var(--hud-surface)] p-4 text-[color:var(--hud-text)] shadow-[0_16px_40px_-28px_rgba(34,211,238,.65)]", className)}>
    <div className="mb-4 flex items-start justify-between gap-3"><div>{eyebrow && <p className="text-xs font-semibold uppercase tracking-[0.16em] text-cyan-200/80">{eyebrow}</p>}<h2 className="mt-1 flex items-center gap-2 text-base font-semibold"><>{Icon && <Icon className="size-4 text-cyan-200" />}</>{title}</h2></div>{action}</div>
    {children}
  </section>;
}

function RevenueTrend({ data, currency, country, loading }: { data: { date: string; amount: number }[]; currency: string; country?: string; loading: boolean }) {
  const hasData = data.some((point) => point.amount > 0);
  const compact = useMemo(() => new Intl.NumberFormat(country ? `en-${country}` : undefined, { notation: "compact", maximumFractionDigits: 1 }), [country]);
  const formatDate = (date: string) => new Date(date).toLocaleDateString(country ? `en-${country}` : undefined, { day: "numeric", month: "short" });

  return <Panel title="Revenue pulse" eyebrow="Sales telemetry" icon={TrendingUp} action={<Link className="text-xs font-medium text-cyan-100 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-cyan-200" href="/reports">Open reports</Link>}>
    {loading ? <Skeleton className="h-56 bg-slate-800" /> : !hasData ? <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-slate-600 px-4 text-center text-sm text-slate-400">No paid orders are available for this trend period.</div> : <div className="h-56"><ResponsiveContainer width="100%" height="100%"><AreaChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -12 }}><defs><linearGradient id="dashboard-preview-revenue" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#67e8f9" stopOpacity={0.38} /><stop offset="100%" stopColor="#67e8f9" stopOpacity={0} /></linearGradient></defs><CartesianGrid vertical={false} stroke="rgb(148 163 184 / .16)" strokeDasharray="3 5" /><XAxis dataKey="date" tickFormatter={formatDate} tick={{ fill: "#92a9bb", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} /><YAxis tickFormatter={(value: number) => compact.format(value)} tick={{ fill: "#92a9bb", fontSize: 11 }} axisLine={false} tickLine={false} width={44} /><Tooltip labelFormatter={(label: string) => formatDate(label)} formatter={(value: number) => formatDashboardCurrency(value, currency, country)} contentStyle={{ background: "#0b1829", border: "1px solid rgb(103 232 249 / .26)", borderRadius: 12, color: "#e5f4ff", fontSize: 12 }} /><Area type="monotone" dataKey="amount" stroke="#67e8f9" strokeWidth={2} fill="url(#dashboard-preview-revenue)" activeDot={{ r: 4, strokeWidth: 0 }} /></AreaChart></ResponsiveContainer></div>}
  </Panel>;
}

function QueueRow({ label, count, tone, href }: { label: string; count: number; tone: Tone; href: string }) {
  return <Link href={href} className="flex items-center justify-between rounded-lg px-2 py-2 text-sm transition hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-cyan-200"><span className="flex items-center gap-2 text-slate-300"><span className={cn("size-2 rounded-full", tone === "success" && "bg-emerald-300", tone === "warning" && "bg-amber-300", tone === "critical" && "bg-rose-300", tone === "cyan" && "bg-cyan-300")} />{label}</span><span className="font-semibold tabular-nums text-white">{count}</span></Link>;
}

export function KitchnliveDashboardPreview() {
  const { branchId, branches } = useBranch();
  const { data: summary, isLoading: summaryLoading, isError: summaryError, refetch: refetchSummary, isFetching: summaryFetching } = useDashboardSummary(branchId);
  const { data: trends, isLoading: trendsLoading } = useDashboardTrends(branchId, 14);
  const { data: displaySettings } = useDisplaySettings(branchId);
  const realtimeState = useRealtimeState();
  const connection = dashboardConnectionCopy(realtimeState);
  const currency = displaySettings?.restaurant.currency ?? "";
  const country = displaySettings?.branch.country;
  const branchName = displaySettings?.branch.name ?? branches.find((branch) => branch.id === branchId)?.name ?? "Selected branch";
  const restaurantName = displaySettings?.restaurant.name ?? "Kitchnlive POS";
  const kitchenActive = summary ? summary.kitchenQueue.new + summary.kitchenQueue.accepted + summary.kitchenQueue.preparing : 0;
  const amount = (value: number | string) => formatDashboardCurrency(value, currency, country);

  return <main style={HUD_STYLE} className="-m-4 min-h-[calc(100dvh-4rem)] bg-[radial-gradient(circle_at_10%_0%,rgb(8_145_178/.24),transparent_28%),radial-gradient(circle_at_90%_12%,rgb(16_185_129/.12),transparent_24%),var(--hud-page)] p-4 text-[color:var(--hud-text)] sm:-m-6 sm:p-6">
    <div className="mx-auto flex max-w-[1600px] flex-col gap-5">
      <header className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--hud-line)] bg-[color:var(--hud-surface)] px-4 py-3 shadow-[0_20px_60px_-36px_rgba(34,211,238,.85)] lg:flex-row lg:items-center">
        <div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-200">Kitchnlive · command centre preview</p><div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1"><h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">Live service map</h1><p className="text-sm text-[color:var(--hud-muted)]">{restaurantName} <span aria-hidden="true">/</span> {branchName}</p></div></div>
        <div className="flex flex-wrap items-center gap-3"><span className={cn("inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm font-medium", toneClass(connection.tone))}><Radio className="size-3.5" aria-hidden="true" /><span>{connection.label}</span></span><span className={cn("inline-flex min-h-9 items-center rounded-full border px-3 text-sm", summaryError ? toneClass("critical") : summaryLoading ? toneClass("warning") : toneClass("success"))}>{summaryError ? "Operational data unavailable" : summaryLoading ? "Loading operational data" : "Operational data current"}</span></div>
      </header>

      {summaryError ? <section role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-300/25 bg-rose-300/10 p-4 text-sm text-rose-50"><span>Dashboard metrics could not be loaded. The live connection indicator only reflects the update channel.</span><Button variant="outline" size="sm" onClick={() => void refetchSummary()} disabled={summaryFetching} className="border-rose-200/40 bg-transparent text-rose-50 hover:bg-rose-200/10 hover:text-white"><RefreshCw className="size-3.5" />Try again</Button></section> : null}

      <section aria-label="Service metrics" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6">
        {summaryLoading || !summary ? Array.from({ length: 6 }).map((_, index) => <Skeleton key={index} className="h-24 rounded-xl bg-slate-800" />) : <><MetricCard label="Today’s revenue" value={summary.todayRevenue} icon={CircleDollarSign} tone="success" href="/reports" formatter={amount} /><MetricCard label="Today’s orders" value={summary.todayOrders} icon={ReceiptText} href="/orders?tab=history" formatter={(value) => Math.round(value).toLocaleString()} /><MetricCard label="Occupied tables" value={summary.tables.occupied} icon={UtensilsCrossed} tone="cyan" href="/tables" formatter={(value) => Math.round(value).toLocaleString()} /><MetricCard label="Kitchen queue" value={kitchenActive} icon={Flame} tone="warning" href="/kds" formatter={(value) => Math.round(value).toLocaleString()} /><MetricCard label="Pending payments" value={summary.pendingPayments.count} icon={CreditCard} tone={summary.pendingPayments.count ? "warning" : "success"} href="/orders?tab=active" formatter={(value) => Math.round(value).toLocaleString()} /><MetricCard label="Low-stock alerts" value={summary.lowStock ?? 0} icon={AlertTriangle} tone={summary.lowStock ? "critical" : "success"} href="/inventory?filter=low" formatter={(value) => summary.lowStock === null ? "—" : Math.round(value).toLocaleString()} /></>}
      </section>

      <section className="min-w-0"><RestaurantScenePreview embedded immersive /></section>

      <section className="grid gap-3 lg:grid-cols-3">
        <Panel title="Service controls" eyebrow="Quick actions" icon={Activity}><div className="[&_button]:border-cyan-300/20 [&_button]:bg-slate-950/45 [&_button]:text-slate-100 [&_button:hover]:bg-cyan-300/10"><QuickActions /></div></Panel>
        <Panel title="Kitchen queue" eyebrow="Production flow" icon={ChefHat} action={<Link href="/kds" className="text-xs font-medium text-cyan-100 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-cyan-200">Open KDS</Link>}>{summaryLoading || !summary ? <Skeleton className="h-28 bg-slate-800" /> : <div className="grid grid-cols-2 divide-x divide-y divide-slate-700/70"><QueueRow label="New" count={summary.kitchenQueue.new} tone="critical" href="/kds" /><QueueRow label="Accepted" count={summary.kitchenQueue.accepted} tone="warning" href="/kds" /><QueueRow label="Preparing" count={summary.kitchenQueue.preparing} tone="warning" href="/kds" /><QueueRow label="Ready" count={summary.kitchenQueue.ready} tone="success" href="/kds" /></div>}</Panel>
        <Panel title="Payment watch" eyebrow="Financial attention" icon={CreditCard}>{summaryLoading || !summary ? <Skeleton className="h-20 bg-slate-800" /> : <div className="rounded-xl border border-slate-700/70 bg-slate-950/25 p-3"><p className="text-sm text-slate-300">{summary.pendingPayments.count === 0 ? "No outstanding payments" : `${summary.pendingPayments.count} payment${summary.pendingPayments.count === 1 ? "" : "s"} awaiting settlement`}</p><p className="mt-1 text-xl font-semibold tabular-nums text-white">{amount(summary.pendingPayments.balance)}</p></div>}</Panel>
      </section>

      <section className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(19rem,.75fr)]">
        <RevenueTrend data={trends?.revenue ?? []} currency={currency} country={country} loading={trendsLoading} />
        <Panel title="Recent order activity" eyebrow="Sales feed" icon={ClipboardList} action={<Link href="/orders?tab=history" className="text-xs font-medium text-cyan-100 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-cyan-200">All orders</Link>}>{summaryLoading ? <Skeleton className="h-56 bg-slate-800" /> : !summary?.recentOrders.length ? <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-slate-600 px-4 text-center text-sm text-slate-400">No orders have been recorded today.</div> : <ol className="divide-y divide-slate-700/70">{summary.recentOrders.slice(0, 6).map((order) => <li key={order.id}><Link href={`/orders?orderId=${order.id}`} className="flex items-center justify-between gap-3 rounded-lg px-2 py-3 transition hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-cyan-200"><div><p className="font-medium text-white">#{order.orderNumber}</p><p className="mt-0.5 text-xs uppercase tracking-wide text-slate-400">{order.type.replaceAll("_", " ")}</p></div><div className="text-right"><p className="font-medium tabular-nums text-emerald-100">{amount(order.totalAmount)}</p><p className="mt-0.5 text-xs text-slate-400">{new Date(order.billedAt).toLocaleTimeString(country ? `en-${country}` : undefined, { hour: "numeric", minute: "2-digit" })}</p></div></Link></li>)}</ol>}</Panel>
      </section>
    </div>
  </main>;
}
