import type { Metadata, Viewport } from "next";
import { DM_Mono, Geist, Geist_Mono, Manrope, Playfair_Display } from "next/font/google";
import { AppProviders } from "@/components/providers/app-providers";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// These Kitchnlive families are registered as opt-in CSS variables. The
// existing operational interface continues to use Geist until each approved
// surface adopts the new design foundation.
const kitchnliveSans = Manrope({
  variable: "--font-kitchnlive-sans-next",
  subsets: ["latin"],
  display: "swap",
});

const kitchnliveDisplay = Playfair_Display({
  variable: "--font-kitchnlive-display-next",
  subsets: ["latin"],
  display: "swap",
});

const kitchnliveMono = DM_Mono({
  variable: "--font-kitchnlive-mono-next",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Kitchnlive POS",
    template: "%s | Kitchnlive POS",
  },
  description: "Local-first restaurant point-of-sale and operations management.",
  manifest: "/manifest.json",
  icons: {
    icon: [{ url: "/brand/kitchnlive-symbol-32.png", sizes: "32x32", type: "image/png" }],
    apple: [{ url: "/brand/kitchnlive-symbol-192.png", sizes: "192x192", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#11795f",
  // Lets the bottom nav / sheets sit inside the notch + home-indicator safe areas.
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${kitchnliveSans.variable} ${kitchnliveDisplay.variable} ${kitchnliveMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
