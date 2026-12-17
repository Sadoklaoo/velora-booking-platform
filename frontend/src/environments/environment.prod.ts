/**
 * Production environment — swapped in for environment.ts by the
 * "production" configuration in angular.json (fileReplacements).
 *
 * apiBase is the live Render API deployed 2026-12-17 (service
 * `velora-api`, Render added the `-soqr` suffix) — no trailing slash.
 */
export const environment = {
  demo: false,
  apiBase: 'https://velora-api-soqr.onrender.com',
};
