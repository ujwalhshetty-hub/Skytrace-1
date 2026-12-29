// src/components/PWAInstallButton.tsx
import React, { useEffect, useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-xl border border-amber-400/30 bg-[#0b1022]/95 px-3 py-2 text-xs font-medium text-amber-200 shadow-lg md:bottom-4"
    >
      <WifiOff className="h-3.5 w-3.5 text-amber-400" />
      <span>Offline Mode — Cached observatory data active</span>
    </div>
  );
};

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  return (
    <>
      {isInstallable ? (
        <button
          onClick={install}
          className={`flex items-center justify-center gap-2 rounded-xl border border-sky-400/30 bg-sky-500/15 text-sky-100 transition hover:bg-sky-500/25 whitespace-nowrap shrink-0 min-h-[42px] ${
            compact ? 'px-3 py-2 text-xs font-medium' : 'w-full px-4 py-2.5 text-xs font-semibold'
          }`}
        >
          <Download className="h-4 w-4 text-sky-300" />
          <span>Install SkyTrace App</span>
        </button>
      ) : (
        <button
          onClick={() => setShowGuide(true)}
          className={`flex items-center justify-center gap-2 rounded-xl border border-indigo-400/25 bg-indigo-500/10 text-indigo-100 transition hover:bg-indigo-500/20 whitespace-nowrap shrink-0 min-h-[42px] ${
            compact ? 'px-3 py-2 text-xs font-medium' : 'w-full px-4 py-2 text-xs font-medium'
          }`}
        >
          <Smartphone className="h-4 w-4 text-indigo-300" />
          <span>{isIOS ? 'Install on iOS' : 'Mobile App Setup'}</span>
        </button>
      )}

      {showGuide && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/84 p-4"
        >
          <div className="sky-panel animate-view-enter w-full max-w-md rounded-2xl p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-white">
                  Install SkyTrace Observatory
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  Run SkyTrace full-screen with offline star catalog caching and landscape mode.
                </p>
              </div>
              <button
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm text-slate-300">
              {isIOS ? (
                <>
                  <p>1. Tap the <strong>Share</strong> icon in Safari’s toolbar.</p>
                  <p>2. Scroll down and select <strong>Add to Home Screen</strong>.</p>
                </>
              ) : (
                <>
                  <p>1. Open your browser menu (Chrome, Edge, or Android WebView).</p>
                  <p>2. Select <strong>Install app</strong> or <strong>Add to Home screen</strong> for standalone landscape support.</p>
                </>
              )}
            </div>
            <button
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-xl bg-sky-500/20 py-2.5 text-sm font-medium text-sky-100 hover:bg-sky-500/30"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
};
