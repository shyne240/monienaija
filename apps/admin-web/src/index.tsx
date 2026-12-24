import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import React from 'react';
/* Design system, imported once for the whole app (Phase 1-3): tokens on
 * :root first, then mn-* primitives, then the legacy bridge that restyles
 * legacy screens inside the shell. Per-screen CSS still loads with its
 * screen; bridge specificity (see legacy-bridge.css) decides conflicts. */
import './design-system/tokens.css';
import './design-system/primitives.css';
import './design-system/legacy-bridge.css';
import { createRoot } from 'react-dom/client';
import App from './App';
import { DEV_AUTH_MOCK } from './config';

/**
 * Development-only design-system gallery.
 *
 * Guarded three ways so it cannot become a product surface by accident:
 *   - `DEV_AUTH_MOCK` is `false` in every production build (`__ADMIN_DEV_AUTH_MOCK__` is defined
 *     as `false` by vite.config.ts, and the fallback checks the runtime as well), so this branch
 *     cannot be taken by a shipped bundle;
 *   - the query flag is explicit (`?gallery=1`), so no ordinary navigation reaches it;
 *   - the chunk is loaded lazily, so it is not in the operator entry bundle at all.
 *
 * It exists because the shared workflow states have a semantic contract — eight states that must
 * stay distinguishable — and that contract is only reviewable by looking at it.
 */
const isGalleryRequest =
  DEV_AUTH_MOCK &&
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('gallery') === '1';

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  if (isGalleryRequest) {
    void import('./dev-gallery/DesignGallery').then(({ DesignGallery }) => {
      root.render(
        <React.StrictMode>
          <DesignGallery />
        </React.StrictMode>,
      );
    });
  } else {
    root.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );
  }
}
