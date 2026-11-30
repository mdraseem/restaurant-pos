import Image from "next/image";
import { cn } from "@/lib/utils";

type LogoVariant = "full" | "horizontal" | "symbol";

const logoVariants: Record<LogoVariant, { height: number; src: string; width: number }> = {
  full: {
    src: "/brand/kitchnlive-logo-full.png",
    width: 2172,
    height: 724,
  },
  horizontal: {
    src: "/brand/kitchnlive-logo-horizontal.png",
    width: 2020,
    height: 390,
  },
  symbol: {
    src: "/brand/kitchnlive-symbol-512.png",
    width: 512,
    height: 512,
  },
};

export function Logo({
  className,
  size = 28,
  variant = "horizontal",
}: {
  className?: string;
  size?: number;
  variant?: LogoVariant;
}) {
  const logo = logoVariants[variant];
  const width = Math.round((logo.width / logo.height) * size);

  return (
    <Image
      src={logo.src}
      alt="Kitchnlive POS"
      width={width}
      height={size}
      sizes={`${width}px`}
      className={cn("h-auto shrink-0 object-contain", className)}
      priority
    />
  );
}
