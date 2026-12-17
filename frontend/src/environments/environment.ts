/**
 * Build-time environment flag.
 *
 * Default (real) build: `demo: false` — the app talks to the real API at
 * http://localhost:3000 (Docker / local dev), exactly as before.
 *
 * Demo build (`ng build --configuration demo`): angular.json swaps this file
 * for environment.demo.ts (`demo: true`), which turns on the in-browser mock
 * API in src/app/demo/ — no backend, simulated data only.
 */
export const environment = {
  demo: false,
  apiBase: 'http://localhost:3000',
};
