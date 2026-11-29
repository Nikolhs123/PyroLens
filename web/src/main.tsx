// Text: Instrument Sans, clear at small sizes. Titles and numbers: Bricolage Grotesque, with more character.
// Browsers download only the weights and character ranges a page actually uses.
import '@fontsource/instrument-sans/400.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/600.css';
import '@fontsource/bricolage-grotesque/600.css';
import '@fontsource/bricolage-grotesque/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles.css';
import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';

// One web app, two pages: /public for everyone, / for dispatchers. The server sends index.html for both.
// Each page is its own chunk, so a citizen's phone never downloads the dispatcher screens (and vice versa).
const isPublic = window.location.pathname === '/public' || window.location.pathname.startsWith('/public/');
const Page = isPublic
  ? lazy(() => import('./public/PublicApp').then((m) => ({ default: m.PublicApp })))
  : lazy(() => import('./App').then((m) => ({ default: m.App })));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<div className="boot" aria-label="Loading" />}>
      <Page />
    </Suspense>
  </StrictMode>,
);
