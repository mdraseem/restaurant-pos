"use client";

import { ShieldAlert } from "lucide-react";
import { RestaurantScenePreview } from "@/components/restaurant-scene/restaurant-scene-preview";
import { Card } from "@/components/ui/card";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";

/**
 * Deliberately unlinked Phase 1A route. Server-side API guards continue to
 * enforce data access; this guard avoids presenting the preview to a role
 * that cannot view both dashboard figures and table data.
 */
export default function ScenePreviewPage() {
  const { data, isLoading } = useCurrentUser();
  if (isLoading) return <div className="h-96 animate-pulse rounded-2xl bg-muted" />;
  const canView = hasPermission(data?.user, "dashboard.sales.view") && hasPermission(data?.user, "tables.view");
  if (!canView) {
    return <Card className="items-center gap-3 p-10 text-center"><ShieldAlert className="h-7 w-7 text-warning" /><h1 className="text-lg font-semibold">Dashboard preview unavailable</h1><p className="max-w-md text-sm text-muted-foreground">Your role does not have permission to view restaurant dashboard and table data.</p></Card>;
  }
  return <RestaurantScenePreview />;
}
