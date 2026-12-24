import '@fontsource/cinzel/400.css';
import '@fontsource/cinzel/600.css';
import '@fontsource/cinzel/700.css';
import '@fontsource/crimson-pro/400.css';
import '@fontsource/crimson-pro/400-italic.css';
import '@fontsource/crimson-pro/500.css';
import '@fontsource/crimson-pro/600.css';
import '@fontsource/crimson-pro/700.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { isNativeApp } from './platform';
import { SingleTabGate } from './ui/SingleTabGate';
import { watchKeyboard } from './ui/keyboard';
import './ui/theme.css';
import './ui/camp.css';
import './ui/campHeader.css';
import './ui/campQuests.css';
import './ui/campCards.css';
import './ui/modals/listReading.css';
import './ui/modals/domainControls.css';
import './ui/modals/storyControls.css';

watchKeyboard();

// The Android app ships its files inside the APK, so it needs no offline cache.
if (import.meta.env.PROD && !isNativeApp() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void (async () => {
      try {
        // The page can finish loading before the saved sheet is in, with no picture drawn yet. Nothing would be kept
        // for going offline then, so wait for the first one.
        for (let i = 0; i < 100 && !document.querySelector('.cs-app img'); i++) await new Promise((r) => setTimeout(r, 100));
        // Wait for initial React-rendered visible images to finish loading before warming CacheStorage.
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        const visiblePending = Array.from(document.images)
          .filter((img) => !img.complete && (img.loading !== 'lazy' || img.getBoundingClientRect().top < window.innerHeight))
          .map(
            (img) =>
              new Promise<void>((resolve) => {
                img.addEventListener('load', () => resolve(), { once: true });
                img.addEventListener('error', () => resolve(), { once: true });
              }),
          );
        if (visiblePending.length > 0) {
          await Promise.race([
            Promise.all(visiblePending),
            new Promise<void>((resolve) => setTimeout(resolve, 1000)),
          ]);
        }

        if ('caches' in window) {
          const cache = await caches.open('cs-v2-assets-v1');
          const urls = new Set<string>();
          for (const img of Array.from(document.images)) {
            for (const raw of [img.getAttribute('data-art-src'), img.currentSrc || img.src]) {
              if (!raw) continue;
              try {
                const url = new URL(raw, window.location.origin);
                if (url.origin === window.location.origin && url.pathname.startsWith('/assets/')) {
                  urls.add(url.pathname + url.search);
                }
              } catch {
                // Ignore malformed image URLs.
              }
            }
          }
          await Promise.all(
            [...urls].map(async (assetUrl) => {
              if (await cache.match(assetUrl)) return;
              // One picture that never finishes must not stop the app being set up to work offline.
              const res = await fetch(assetUrl, { signal: AbortSignal.timeout(60_000) });
              if (res.ok) await cache.put(assetUrl, res);
            }),
          );
        }
      } catch {
        // Progressive cache warm-up; ignore failures.
      }
      await navigator.serviceWorker.register('/sw.js');
    })().catch(() => {
      // Offline cache registration is progressive; ignore if unavailable.
    });
  });
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found');
}

createRoot(rootElement).render(
  <StrictMode>
    <SingleTabGate>
      <App />
    </SingleTabGate>
  </StrictMode>,
);
