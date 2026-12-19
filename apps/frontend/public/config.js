// Runtime configuration placeholder.
//
// In production this file is overwritten at container start by entrypoint.sh,
// which injects window.runtimeConfig.API_BASE_URL from the BACKEND_API_BASE_URL
// environment variable. Locally it stays empty so src/api.js falls back to
// import.meta.env.VITE_BACKEND_API_URL (see apps/frontend/env/.env.local).
//
// Do not put secrets here: this file is served to the browser.
window.runtimeConfig = window.runtimeConfig || {};
