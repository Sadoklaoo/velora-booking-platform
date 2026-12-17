/**
 * Production environment — swapped in for environment.ts by the
 * "production" configuration in angular.json (fileReplacements).
 *
 * apiBase is the Render API (service name `velora-api` in render.yaml).
 * If Render assigns a different URL (name taken), replace this with the
 * actual service URL from the Render dashboard, e.g.
 * https://velora-api-xxxx.onrender.com — no trailing slash.
 */
export const environment = {
  demo: false,
  apiBase: 'https://velora-api.onrender.com',
};
