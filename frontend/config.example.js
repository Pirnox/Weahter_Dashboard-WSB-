// Skopiuj jako config.js. Przy deployu scripts/deploy-frontend.sh generuje go automatycznie
// z outputu ApiUrl stacka. Lokalnie z mockiem: http://localhost:8081
window.APP_CONFIG = {
  apiUrl: "http://localhost:8081",
  // Opcjonalnie: miasto pokazywane przy pierwszej wizycie (domyslnie Warszawa)
  // defaultPlace: { label: "Kraków, Polska", lat: 50.06, lon: 19.94 },
};
