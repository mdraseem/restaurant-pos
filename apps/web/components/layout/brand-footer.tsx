import { LifeBuoy } from "lucide-react";

export function BrandFooter() {
  return (
    <div className="flex flex-col gap-2 border-t border-sidebar-border px-4 py-4">
      <a
        href="https://kitchnlive.vercel.app/contact"
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-10 items-center justify-center gap-1.5 rounded-[var(--kitchnlive-radius-sm)] border border-sidebar-border px-3 py-1.5 text-xs font-semibold text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sidebar-ring"
      >
        <LifeBuoy className="h-3.5 w-3.5" />
        Kitchnlive POS support
      </a>
      <a
        href="https://kitchnlive.vercel.app"
        target="_blank"
        rel="noopener noreferrer"
        className="w-fit rounded-sm text-left text-xs font-medium leading-tight text-sidebar-foreground/70 transition-colors hover:text-sidebar-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sidebar-ring"
      >
        Kitchnlive
      </a>
    </div>
  );
}
