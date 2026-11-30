"use client";

import { ShieldAlert } from "lucide-react";
import { KitchnliveDashboardPreview } from "@/components/dashboard-preview/kitchnlive-dashboard-preview";
import { Card } from "@/components/ui/card";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";

/** Unlinked preview route: the existing API and page-level permission checks stay authoritative. */
export default function DashboardPreviewPage() {
  const { data, isLoading } = useCurrentUser();
  if (isLoading) return <div className="h-96 animate-pulse rounded-2xl bg-muted" />;
  const canView = hasPermission(data?.user, "dashboard.sales.view") && hasPermission(data?.user, "tables.view");
  if (!canView) return <Card className="items-center gap-3 p-10 text-center"><ShieldAlert className="h-7 w-7 text-warning" /><h1 className="text-lg font-semibold">Dashboard preview unavailable</h1><p className="max-w-md text-sm text-muted-foreground">Your role does not have permission to view restaurant dashboard and table data.</p></Card>;
  return <KitchnliveDashboardPreview />;
}
