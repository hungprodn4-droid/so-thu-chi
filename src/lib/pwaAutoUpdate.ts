declare const __APP_BUILD_ID__: string;

export const APP_BUILD_ID: string =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev';

let reloading = false;

export async function forceRefreshApp(): Promise<void> {
  if (reloading) return;
  reloading = true;
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (r) => {
          try {
            await r.update();
            r.waiting?.postMessage({ type: 'SKIP_WAITING' });
          } catch {
            // ignore
          }
        })
      );
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // ignore
  }
  const url = new URL(window.location.href);
  url.searchParams.set('_v', String(Date.now()));
  window.location.replace(url.toString());
}

export async function checkServerBuildAndAutoReload(): Promise<{
  updated: boolean;
  serverBuildId: string;
}> {
  try {
    const resp = await fetch(`/api/health?_t=${Date.now()}`, {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!resp.ok) return { updated: false, serverBuildId: APP_BUILD_ID };
    const data = (await resp.json()) as { buildId?: string };
    const serverBuildId = data.buildId || 'dev';
    if (
      APP_BUILD_ID !== 'dev' &&
      serverBuildId !== 'dev' &&
      serverBuildId !== APP_BUILD_ID
    ) {
      // Prevent infinite reload loop if CDN ever serves stale HTML once
      const lastTried = sessionStorage.getItem('stc_auto_reload_target');
      if (lastTried !== serverBuildId) {
        sessionStorage.setItem('stc_auto_reload_target', serverBuildId);
        await forceRefreshApp();
        return { updated: true, serverBuildId };
      }
    }
    return { updated: false, serverBuildId };
  } catch {
    return { updated: false, serverBuildId: APP_BUILD_ID };
  }
}

export function initAutoUpdateServiceWorker(): void {
  // Clean temporary cache-bust query param from address bar if present
  try {
    const currentUrl = new URL(window.location.href);
    if (currentUrl.searchParams.has('_v')) {
      currentUrl.searchParams.delete('_v');
      window.history.replaceState({}, '', currentUrl.toString());
    }
  } catch {
    // ignore
  }

  if (!import.meta.env.PROD) return;

  if ('serviceWorker' in navigator) {
    let hadController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      if (!reloading) {
        reloading = true;
        window.location.reload();
      }
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          void reg.update();
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                installing.postMessage({ type: 'SKIP_WAITING' });
              }
            });
          });
        })
        .catch(() => {});
    });
  }

  // Check immediately on startup, whenever app returns to foreground on mobile, and every 60s
  void checkServerBuildAndAutoReload();

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkServerBuildAndAutoReload();
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
      }
    }
  });

  window.addEventListener('focus', () => {
    void checkServerBuildAndAutoReload();
  });

  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void checkServerBuildAndAutoReload();
    }
  }, 60_000);
}
