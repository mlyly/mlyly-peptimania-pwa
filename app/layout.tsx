import type {Metadata, Viewport} from "next";
import {Geist, Geist_Mono} from "next/font/google";
import "./globals.css";

import {THEME_INIT_SCRIPT} from "@/lib/theme";
import {AppNav} from "@/components/app/app-nav";
import {OfflineNotice} from "@/components/app/offline-notice";
import {DoseReminderWatcher} from "@/components/notifications/dose-reminder-watcher";
import {NotificationSync} from "@/components/notifications/notification-sync";
import {Toaster} from "@/components/ui/toaster";
import {TermsGate} from "@/components/legal/terms-gate";
import {ServiceWorkerRegister} from "@/components/pwa/service-worker-register";
import {MobileZoomLock} from "@/components/pwa/mobile-zoom-lock";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const APP_NAME = "Peptimania";
const APP_DESCRIPTION =
    "Privacy-first, offline-capable peptide & medication tracker. All data stays in your browser.";

export const metadata: Metadata = {
    title: {
        default: `${APP_NAME} — Peptide & Medication Tracker`,
        template: `%s — ${APP_NAME}`,
    },
    description: APP_DESCRIPTION,
    applicationName: APP_NAME,
    manifest: "/manifest.webmanifest",
    appleWebApp: {
        capable: true,
        statusBarStyle: "black-translucent",
        title: APP_NAME,
    },
    icons: {
        icon: "/icons/icon-192.png",
        apple: "/icons/apple-touch-icon.png",
    },
};

export const viewport: Viewport = {
    width: "device-width",
    initialScale: 1,
    // App-like feel on phones/tablets: no pinch or double-tap zoom. Desktop
    // browsers ignore these values for page zoom, so desktop zoom still works.
    // Android Chrome ignores `user-scalable=no`, so `MobileZoomLock` adds a
    // touch guard; the CSS media query below covers the scroll/pinch surface.
    maximumScale: 1,
    userScalable: false,
    viewportFit: "cover",
    themeColor: [
        {media: "(prefers-color-scheme: light)", color: "#ffffff"},
        {media: "(prefers-color-scheme: dark)", color: "#0a0a0a"},
    ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
    <head>
        <script dangerouslySetInnerHTML={{__html: THEME_INIT_SCRIPT}}/>
    </head>
    <body className="min-h-full flex flex-col">
    <OfflineNotice/>
    <a
        href="#main"
        className="bg-background text-foreground focus-visible:ring-ring/50 sr-only z-50 rounded-md border px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus-visible:ring-[3px]"
    >
        Skip to content
    </a>
    <AppNav/>
    {/* The one <main> landmark. Bottom padding keeps content clear of the
        phone tab bar. */}
    <main
        id="main"
        tabIndex={-1}
        className="flex flex-1 flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] outline-none lg:pb-0"
    >
        {children}
    </main>
    <TermsGate/>
    <Toaster/>
    <ServiceWorkerRegister/>
    <DoseReminderWatcher/>
    <NotificationSync/>
    <MobileZoomLock/>
    </body>
    </html>
  );
}
