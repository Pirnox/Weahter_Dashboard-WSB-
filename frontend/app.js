/* Weather Dashboard - frontend (vanilla JS, bez frameworka).
 * Konfiguracja: window.APP_CONFIG.apiUrl (plik config.js generowany przy deployu).
 * Wszystkie dane z API wstawiane przez textContent (bez innerHTML) -> brak XSS.
 *
 * "Miejsce" (place) = { label, lat, lon } - wybrane z podpowiedzi, jednoznaczne.
 * Stare ulubione bez wspolrzednych: { label } -> zapytanie po nazwie.
 */
(() => {
  "use strict";

  const API_URL = ((window.APP_CONFIG && window.APP_CONFIG.apiUrl) || "").replace(/\/+$/, "");
  const TZ = "Europe/Warsaw";
  const LS_CLIENT = "wd.clientId";
  const LS_LAST = "wd.lastPlace";
  const REQUEST_TIMEOUT_MS = 10000;
  const SUGGEST_DEBOUNCE_MS = 300;
  const SUGGEST_MIN_LEN = 3; // jak GEO_MIN_LEN w Lambdzie
  // Miejsce pokazywane przy pierwszej wizycie (brak zapisanego ostatniego miasta).
  // Mozna nadpisac w config.js: defaultPlace: { label, lat, lon }
  const DEFAULT_PLACE = (window.APP_CONFIG && window.APP_CONFIG.defaultPlace)
    || { label: "Warszawa, Polska", lat: 52.23, lon: 21.01 };

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  };

  // ------------------------------------------------------------------ formatowanie
  const fmtTime = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const fmtDateTime = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const fmtDay = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, weekday: "long", day: "numeric", month: "short" });
  const fmtNum = (v, digits = 0) => (v === null || v === undefined ? "–" : Number(v).toLocaleString("pl-PL", { maximumFractionDigits: digits }));
  const iconUrl = (code) => `https://openweathermap.org/img/wn/${encodeURIComponent(code)}@2x.png`;
  const WIND_DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const windDir = (deg) => (deg === null || deg === undefined ? "" : " " + WIND_DIRS[Math.round(deg / 45) % 8]);
  const dayLabel = (isoDate) => fmtDay.format(new Date(isoDate + "T12:00:00Z"));

  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(["pl"], { type: "region" }); } catch { /* stare przegladarki */ }
  const countryName = (code) => {
    if (!code) return "";
    try { return (regionNames && regionNames.of(code)) || code; } catch { return code; }
  };
  const flag = (code) => (/^[A-Z]{2}$/.test(code || "")
    ? String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "");

  const favId = (p) => (p.lat !== undefined && p.lat !== null
    ? `@${Number(p.lat).toFixed(2)},${Number(p.lon).toFixed(2)}`
    : p.label.trim().replace(/\s+/g, " ").toLocaleLowerCase("pl-PL").replace(/, /g, ","));

  // ------------------------------------------------------------------ API
  function clientId() {
    let id = localStorage.getItem(LS_CLIENT);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(LS_CLIENT, id);
    }
    return id;
  }

  class ApiError extends Error {
    constructor(message, status, code) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }

  async function api(path, { method = "GET", body, signal } = {}) {
    if (!API_URL) throw new ApiError("Brak konfiguracji adresu API (config.js).", 0, "no_config");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    if (signal) signal.addEventListener("abort", () => ctrl.abort(), { once: true });
    let resp;
    try {
      resp = await fetch(API_URL + path, {
        method,
        headers: { "X-Client-Id": clientId(), ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch (e) {
      if (signal && signal.aborted) throw new ApiError("Anulowano.", 0, "aborted");
      // F5: brak polaczenia
      if (!navigator.onLine) throw new ApiError("Brak połączenia z internetem. Sprawdź sieć i spróbuj ponownie.", 0, "offline");
      if (e.name === "AbortError") throw new ApiError("Serwer nie odpowiada. Spróbuj ponownie za chwilę.", 0, "timeout");
      throw new ApiError("Nie udało się połączyć z serwerem. Spróbuj ponownie.", 0, "network");
    } finally {
      clearTimeout(timer);
    }
    if (resp.status === 204) return null;
    let data = null;
    try { data = await resp.json(); } catch { /* np. pusta odpowiedz bramki */ }
    if (!resp.ok) {
      if (resp.status === 429 && !(data && data.message)) {
        throw new ApiError("Zbyt wiele zapytań. Odczekaj chwilę i spróbuj ponownie.", 429, "rate_limited");
      }
      throw new ApiError((data && data.message) || `Błąd serwera (${resp.status}).`, resp.status, data && data.error);
    }
    return data;
  }

  const getWeather = (place) => api(place.lat !== undefined && place.lat !== null
    ? `/weather?lat=${encodeURIComponent(place.lat)}&lon=${encodeURIComponent(place.lon)}`
    : "/weather?city=" + encodeURIComponent(place.label));
  const getCities = (q, signal) => api("/cities?q=" + encodeURIComponent(q), { signal }).then((d) => d.cities);
  const listFavorites = () => api("/favorites").then((d) => d.favorites);
  const addFavorite = (p) => api("/favorites", { method: "POST", body: { city: p.label, lat: p.lat, lon: p.lon } });
  const removeFavorite = (id) => api("/favorites/" + encodeURIComponent(id), { method: "DELETE" });

  // ------------------------------------------------------------------ stan
  const state = { current: null, favorites: [] };

  function showAlert(message, kind = "error") {
    const a = $("alert");
    a.textContent = message;
    a.className = "alert" + (kind === "warn" ? " warn" : "");
    a.hidden = false;
  }
  const hideAlert = () => { $("alert").hidden = true; };

  // ------------------------------------------------------------------ podpowiedzi (combobox)
  const sug = { items: [], active: -1, timer: null, ctrl: null, seq: 0 };
  const input = () => $("city-input");

  /** Zamienia wyniki /cities na miejsca z czytelna etykieta. Region tylko gdy nazwa+kraj sie powtarza. */
  function toPlaces(cities) {
    const count = {};
    cities.forEach((c) => { const k = c.name + "|" + c.country; count[k] = (count[k] || 0) + 1; });
    return cities.map((c) => {
      const ambiguous = count[c.name + "|" + c.country] > 1 && c.state;
      const sub = [c.state, countryName(c.country)].filter(Boolean).join(", ");
      return {
        label: [c.name, ambiguous ? c.state : null, countryName(c.country)].filter(Boolean).join(", "),
        name: c.name, sub, country: c.country, lat: c.lat, lon: c.lon,
      };
    });
  }

  function closeSuggestions() {
    $("suggestions").hidden = true;
    input().setAttribute("aria-expanded", "false");
    input().removeAttribute("aria-activedescendant");
    sug.active = -1;
  }

  function renderSuggestions(info) {
    const list = $("suggestions");
    if (info) {
      list.replaceChildren(el("li", "s-info", info));
    } else if (!sug.items.length) {
      closeSuggestions();
      return;
    } else {
      list.replaceChildren(...sug.items.map((p, i) => {
        const li = el("li");
        li.id = "sug-" + i;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(i === sug.active));
        li.append(el("span", "s-flag", flag(p.country)), el("span", "s-name", p.name), el("span", "s-sub", p.sub));
        // mousedown zamiast click: wybor zanim input straci focus
        li.addEventListener("mousedown", (ev) => { ev.preventDefault(); choose(p); });
        return li;
      }));
    }
    list.hidden = false;
    input().setAttribute("aria-expanded", "true");
    if (sug.active >= 0) input().setAttribute("aria-activedescendant", "sug-" + sug.active);
    else input().removeAttribute("aria-activedescendant");
  }

  function onInput() {
    clearTimeout(sug.timer);
    const q = input().value.trim();
    if (q.length < SUGGEST_MIN_LEN) { sug.items = []; closeSuggestions(); return; }
    sug.timer = setTimeout(() => fetchSuggestions(q), SUGGEST_DEBOUNCE_MS);
  }

  async function fetchSuggestions(q) {
    if (sug.ctrl) sug.ctrl.abort();
    sug.ctrl = new AbortController();
    const seq = ++sug.seq;
    try {
      const places = toPlaces(await getCities(q, sug.ctrl.signal));
      if (seq !== sug.seq) return; // przyszla nowsza odpowiedz
      sug.items = places;
      sug.active = -1;
      if (document.activeElement === input()) renderSuggestions(places.length ? null : "Brak pasujących miast");
    } catch (e) {
      if (e.code === "aborted" || seq !== sug.seq) return;
      sug.items = [];
      if (e.code === "invalid_city") renderSuggestions("Nazwa zawiera niedozwolone znaki");
      else closeSuggestions(); // bledy sieci pokaze dopiero wyszukiwanie
    }
  }

  function onKeyDown(ev) {
    const open = !$("suggestions").hidden && sug.items.length;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      if (!open) return;
      ev.preventDefault();
      const n = sug.items.length;
      sug.active = ev.key === "ArrowDown" ? (sug.active + 1) % n : (sug.active - 1 + n) % n;
      renderSuggestions();
      $("sug-" + sug.active).scrollIntoView({ block: "nearest" });
    } else if (ev.key === "Enter" && open && sug.active >= 0) {
      ev.preventDefault();
      choose(sug.items[sug.active]);
    } else if (ev.key === "Escape") {
      closeSuggestions();
    }
  }

  function choose(place) {
    clearTimeout(sug.timer);
    if (sug.ctrl) sug.ctrl.abort();
    input().value = place.label;
    sug.items = [];
    closeSuggestions();
    showPlace(place);
  }

  /** Enter / "Szukaj" bez wyboru z listy: bierzemy najlepsze trafienie geocodingu. */
  async function submitSearch() {
    const q = input().value.trim().replace(/\s+/g, " ");
    if (!q) return;
    if (sug.items.length) return choose(sug.items[Math.max(sug.active, 0)]);
    clearTimeout(sug.timer);
    setBusy(true);
    hideAlert();
    try {
      if (sug.ctrl) sug.ctrl.abort();
      const places = toPlaces(await getCities(q));
      if (!places.length) throw new ApiError("Nie znaleziono takiego miasta.", 404, "city_not_found");
      choose(places[0]);
    } catch (e) {
      setBusy(false);
      showAlert(e.message, e.status === 429 ? "warn" : "error");
    }
  }

  function setBusy(busy) {
    const btn = $("search-btn");
    btn.disabled = busy;
    btn.textContent = busy ? "Szukam…" : "Szukaj";
  }

  // ------------------------------------------------------------------ render: pogoda
  function renderWeather(place, data) {
    const { city, current, hourly, daily } = data;
    $("cur-city").textContent = place.label
      || (city.country ? `${city.name}, ${countryName(city.country)}` : city.name);
    $("cur-time").textContent = "Pomiar: " + fmtDateTime.format(new Date(current.time));
    $("cur-icon").src = iconUrl(current.icon);
    $("cur-icon").alt = current.description;
    $("cur-temp").textContent = fmtNum(current.temp);
    $("cur-desc").textContent = current.description;
    $("cur-feels").textContent = fmtNum(current.feelsLike) + " °C";
    $("cur-humidity").textContent = fmtNum(current.humidity) + " %";
    $("cur-pressure").textContent = fmtNum(current.pressure) + " hPa";
    $("cur-wind").textContent = fmtNum(current.windSpeed, 1) + " m/s" + windDir(current.windDeg);
    $("cur-meta").textContent = (data.cached
      ? "Dane z pamięci podręcznej (odświeżane co 10 min)."
      : "Dane pobrane " + fmtTime.format(new Date(data.fetchedAt || current.time)) + ".")
      + " Godziny w strefie czasu polskiego.";

    $("hourly").replaceChildren(...hourly.map((h) => {
      const li = el("li");
      const img = el("img");
      img.src = iconUrl(h.icon); img.alt = h.description; img.width = 48; img.height = 48; img.title = h.description;
      li.append(el("div", "muted small", fmtTime.format(new Date(h.time))), img,
        el("div", "t", fmtNum(h.temp) + "°"), el("div", "muted small", "☂ " + fmtNum(h.pop) + "%"));
      return li;
    }));

    $("daily").replaceChildren(...daily.map((d) => {
      const li = el("li");
      const img = el("img");
      img.src = iconUrl(d.icon); img.alt = d.description; img.width = 40; img.height = 40;
      li.append(el("span", "day", dayLabel(d.date)), img, el("span", "d", d.description),
        el("span", "pop muted small", "☂ " + fmtNum(d.pop) + "%"),
        el("span", "range", `${fmtNum(d.tempMin)}° / ${fmtNum(d.tempMax)}°`));
      return li;
    }));

    $("weather").hidden = false;
    updateFavToggle();
  }

  function updateFavToggle() {
    if (!state.current) return;
    const id = favId(state.current);
    const isFav = state.favorites.some((f) => f.id === id);
    const btn = $("fav-toggle");
    btn.setAttribute("aria-pressed", String(isFav));
    btn.textContent = isFav ? "★ W ulubionych" : "☆ Dodaj do ulubionych";
  }

  async function showPlace(place) {
    setBusy(true);
    hideAlert();
    try {
      const data = await getWeather(place);
      state.current = { label: place.label, lat: place.lat, lon: place.lon };
      localStorage.setItem(LS_LAST, JSON.stringify(state.current));
      renderWeather(place, data);
    } catch (e) {
      showAlert(e.message, e.status === 429 ? "warn" : "error");
    } finally {
      setBusy(false);
    }
  }

  // ------------------------------------------------------------------ render: ulubione (pulpit)
  async function loadFavorites() {
    try {
      state.favorites = await listFavorites();
    } catch (e) {
      showAlert("Nie udało się wczytać ulubionych: " + e.message);
      state.favorites = [];
    }
    renderFavorites();
    updateFavToggle();
  }

  function renderFavorites() {
    $("fav-empty").hidden = state.favorites.length > 0;
    $("fav-grid").replaceChildren(...state.favorites.map((f) => {
      const place = { label: f.city, lat: f.lat, lon: f.lon };
      const li = el("li", "card fav-card");
      li.tabIndex = 0;
      li.setAttribute("role", "button");
      li.setAttribute("aria-label", "Pokaż pogodę: " + f.city);
      const remove = el("button", "remove", "×");
      remove.type = "button";
      remove.title = "Usuń z ulubionych";
      remove.setAttribute("aria-label", "Usuń " + f.city + " z ulubionych");
      remove.addEventListener("click", (ev) => { ev.stopPropagation(); removeFav(f.id); });
      const row = el("div", "row");
      const t = el("span", "t", "…");
      row.append(t);
      const desc = el("div", "muted small", "Wczytywanie…");
      li.append(remove, el("div", "name", f.city), row, desc);
      const open = () => { input().value = f.city; showPlace(place); window.scrollTo({ top: 0, behavior: "smooth" }); };
      li.addEventListener("click", open);
      li.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(); } });

      // Krok 5 z opisu dzialania: dla kazdego ulubionego GET /weather
      getWeather(place).then((d) => {
        const img = el("img");
        img.src = iconUrl(d.current.icon); img.alt = d.current.description; img.width = 48; img.height = 48;
        t.textContent = fmtNum(d.current.temp) + "°C";
        row.prepend(img);
        desc.textContent = d.current.description;
      }).catch((e) => {
        li.classList.add("error");
        t.textContent = e.message;
        desc.textContent = "";
      });
      return li;
    }));
  }

  async function removeFav(id) {
    hideAlert();
    try {
      await removeFavorite(id);
      await loadFavorites();
    } catch (e) {
      showAlert(e.message);
    }
  }

  async function toggleCurrentFavorite() {
    if (!state.current) return;
    const id = favId(state.current);
    if (state.favorites.some((f) => f.id === id)) return removeFav(id);
    hideAlert();
    try {
      await addFavorite(state.current);
      await loadFavorites();
    } catch (e) {
      showAlert(e.message, e.status === 409 ? "warn" : "error");
    }
  }

  // ------------------------------------------------------------------ init
  function init() {
    $("search-form").addEventListener("submit", (ev) => { ev.preventDefault(); submitSearch(); });
    input().addEventListener("input", onInput);
    input().addEventListener("keydown", onKeyDown);
    input().addEventListener("blur", () => setTimeout(closeSuggestions, 100));
    input().addEventListener("focus", () => { if (sug.items.length) renderSuggestions(); });
    $("fav-toggle").addEventListener("click", toggleCurrentFavorite);
    $("fav-refresh").addEventListener("click", loadFavorites);
    window.addEventListener("offline", () => showAlert("Utracono połączenie z internetem.", "warn"));
    window.addEventListener("online", hideAlert);

    if (!API_URL) {
      showAlert("Brak konfiguracji adresu API. Uzupełnij plik config.js (patrz config.example.js).");
      return;
    }
    loadFavorites();
    let start = DEFAULT_PLACE;
    try {
      const last = JSON.parse(localStorage.getItem(LS_LAST) || "null");
      if (last && last.label) start = last;
    } catch { localStorage.removeItem(LS_LAST); }
    // Pole wyszukiwania zostaje puste - od razu mozna wpisac inne miasto.
    showPlace(start);
  }

  init();
})();
