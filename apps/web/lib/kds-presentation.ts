import type { KotStatusDto } from "@nodedr-restaurant/types";

export type KdsStatusPresentation = {
  label: string;
  laneClassName: string;
  countClassName: string;
};

// This is presentation only: the KDS keeps its existing status transitions,
// ordering, and urgency rules. The classes provide a stable, legible visual
// language for the four server-provided states.
const STATUS_PRESENTATION: Record<KotStatusDto, KdsStatusPresentation> = {
  NEW: {
    label: "New",
    laneClassName: "border-[color-mix(in_srgb,var(--kitchnlive-lime),transparent_30%)] bg-[color-mix(in_srgb,var(--kitchnlive-lime),transparent_88%)]",
    countClassName: "bg-[var(--kitchnlive-lime)] text-[var(--kitchnlive-ink)]",
  },
  ACCEPTED: {
    label: "Accepted",
    laneClassName: "border-[color-mix(in_srgb,var(--kitchnlive-green),transparent_50%)] bg-[color-mix(in_srgb,var(--kitchnlive-green),transparent_92%)]",
    countClassName: "bg-[var(--kitchnlive-green)] text-[var(--kitchnlive-cream)]",
  },
  PREPARING: {
    label: "Preparing",
    laneClassName: "border-warning/45 bg-warning/8",
    countClassName: "bg-warning text-warning-foreground",
  },
  READY: {
    label: "Ready",
    laneClassName: "border-success/45 bg-success/8",
    countClassName: "bg-success text-success-foreground",
  },
  SERVED: {
    label: "Served",
    laneClassName: "border-success/45 bg-success/8",
    countClassName: "bg-success text-success-foreground",
  },
  REJECTED: {
    label: "Rejected",
    laneClassName: "border-destructive/45 bg-destructive/8",
    countClassName: "bg-destructive text-destructive-foreground",
  },
  CANCELLED: {
    label: "Cancelled",
    laneClassName: "border-destructive/45 bg-destructive/8",
    countClassName: "bg-destructive text-destructive-foreground",
  },
};

export function getKdsStatusPresentation(status: KotStatusDto): KdsStatusPresentation {
  return STATUS_PRESENTATION[status];
}
