"use client";

import React, { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function PwaInstallButton() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [isIosSafari, setIsIosSafari] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    setIsStandalone(standalone);

    const ua = window.navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(ua);
    const safari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    setIsIosSafari(ios && safari);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsStandalone(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (isStandalone) return null;

  const handleInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setDeferredPrompt(null);
      }
      return;
    }
    if (isIosSafari) {
      setShowIosGuide(true);
    }
  };

  if (!deferredPrompt && !isIosSafari) return null;

  return (
    <>
      <button
        type="button"
        onClick={handleInstall}
        className="clay-primary-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11.5px] font-extrabold text-white transition active:scale-[0.98]"
      >
        <Download className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Install App</span>
        <span className="sm:hidden">Install</span>
      </button>

      {showIosGuide && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-4 backdrop-blur-xs sm:items-center">
          <div className="clay-surface w-full max-w-sm rounded-[26px] p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#172b28]">
                Install SafiPay Admin on iPhone
              </h3>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="clay-badge rounded-xl p-1.5 text-[#5c706a]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-[#5c706a]">
              1. Tap the{" "}
              <span className="inline-flex items-center gap-1 rounded bg-[#eaf3f0] px-1.5 py-0.5 font-bold text-[#173c37]">
                <Share className="h-3 w-3" /> Share
              </span>{" "}
              button at the bottom of Safari.
              <br />
              2. Scroll down and tap <strong>Add to Home Screen</strong>.
              <br />
              3. SafiPay Admin will open full-screen like a native app.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
