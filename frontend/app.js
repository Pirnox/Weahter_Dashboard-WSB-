/* Weather Dashboard - frontend (vanilla JS, bez frameworka).
 *
 * Konfiguracja: window.APP_CONFIG (config.js): { apiUrl, defaultPlace? }
 * Bezpieczenstwo: dane z API wstawiane wylacznie przez textContent; innerHTML tylko dla statycznych
 * szablonow SVG z icons.js (bez danych uzytkownika).
 * "Miejsce" (place) = { label, lat, lon } - z podpowiedzi, jednoznaczne.
 */
(() => {
  "use strict";

  const CFG = window.APP_CONFIG || {};
  const API_URL = (CFG.apiUrl || "").replace(/\/+$/, "");
  const DEFAULT_PLACE = CFG.defaultPlace || { label: "Warszawa, Polska", lat: 52.23, lon: 21.01 };
  const TZ = "Europe/Warsaw";
  const LS = { client: "wd.clientId", last: "wd.lastPlace", theme: "wd.theme", motion: "wd.motion" };
  const REQUEST_TIMEOUT_MS = 10000;
  const SUGGEST_DEBOUNCE_MS = 300;
  const SUGGEST_MIN_LEN = 3; // jak GEO_MIN_LEN w Lambdzie
  const { iconSvg, setSky, LOADER_SVG } = window.WDIcons;

  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  };
  const svgEl = (markup) => { const d = document.createElement("div"); d.innerHTML = markup; return d.firstElementChild; };
  const reduceMq = window.matchMedia("(prefers-reduced-motion: reduce)");
  /** Czy animacje sa ograniczone (systemowe "ogranicz ruch" w trybie Auto albo recznie wylaczone). */
  const reduced = () => root.getAttribute("data-motion") === "reduced";

  // ================================================================== formatowanie
  const fmtTime = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const fmtDateTime = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const fmtWeekday = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, weekday: "long" });
  const fmtShortDate = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, day: "numeric", month: "short" });
  const fmtNum = (v, digits = 0) => (v === null || v === undefined ? "–" : Number(v).toLocaleString("pl-PL", { maximumFractionDigits: digits }));
  const WIND_DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const windDir = (deg) => (deg === null || deg === undefined ? "" : " " + WIND_DIRS[Math.round(deg / 45) % 8]);
  const cap = (t) => (t ? t.charAt(0).toLocaleUpperCase("pl-PL") + t.slice(1) : "");
  const dayDate = (isoDate) => new Date(isoDate + "T12:00:00Z");
  const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());

  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(["pl"], { type: "region" }); } catch { /* starsze przegladarki */ }
  const countryName = (code) => {
    if (!code) return "";
    try { return (regionNames && regionNames.of(code)) || code; } catch { return code; }
  };
  const flag = (code) => (/^[A-Z]{2}$/.test(code || "")
    ? String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "");

  /** Kolor temperatury: -15 C niebieski ... 35 C czerwony. */
  const tempColor = (t) => {
    const k = Math.max(0, Math.min(1, (t + 15) / 50));
    return `hsl(${Math.round(220 - k * 215)} 85% 55%)`;
  };

  const favId = (p) => (p.lat !== undefined && p.lat !== null
    ? `@${Number(p.lat).toFixed(2)},${Number(p.lon).toFixed(2)}`
    : p.label.trim().replace(/\s+/g, " ").toLocaleLowerCase("pl-PL").replace(/, /g, ","));

  // ================================================================== motyw
  const darkMq = window.matchMedia("(prefers-color-scheme: dark)");
  const getPref = () => { try { return localStorage.getItem(LS.theme) || "auto"; } catch { return "auto"; } };

  function applyTheme(pref, animate) {
    const dark = pref === "dark" || (pref === "auto" && darkMq.matches);
    if (animate && !reduced()) {
      root.classList.add("theme-anim");
      setTimeout(() => root.classList.remove("theme-anim"), 400);
    }
    root.setAttribute("data-theme", dark ? "dark" : "light");
    root.setAttribute("data-theme-pref", pref);
    document.querySelectorAll("[data-theme-choice]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.themeChoice === pref)));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? "#0b1226" : "#4f8fdc";
  }

  function initTheme() {
    applyTheme(getPref(), false);
    document.querySelectorAll("[data-theme-choice]").forEach((b) => b.addEventListener("click", () => {
      const pref = b.dataset.themeChoice;
      try { localStorage.setItem(LS.theme, pref); } catch { /* tryb prywatny */ }
      applyTheme(pref, true);
    }));
    // "auto" reaguje na zmiane motywu systemu na zywo
    darkMq.addEventListener("change", () => { if (getPref() === "auto") applyTheme("auto", true); });
  }

  // ================================================================== animacje: auto / wl. / wyl.
  const MOTION = {
    auto: { badge: "A", label: "Animacje: automatycznie (wg ustawień systemu)" },
    on: { badge: "", label: "Animacje: włączone" },
    off: { badge: "", label: "Animacje: wyłączone" },
  };
  const getMotionPref = () => { try { return localStorage.getItem(LS.motion) || "auto"; } catch { return "auto"; } };

  function applyMotion(pref) {
    const isReduced = pref === "off" || (pref === "auto" && reduceMq.matches);
    const changed = (root.getAttribute("data-motion") === "reduced") !== isReduced;
    root.setAttribute("data-motion", isReduced ? "reduced" : "full");
    root.setAttribute("data-motion-pref", pref);
    const btn = $("motion-toggle");
    btn.title = MOTION[pref].label + " - kliknij, aby zmienić";
    btn.setAttribute("aria-label", MOTION[pref].label);
    $("motion-badge").textContent = MOTION[pref].badge;
    $("motion-badge").hidden = !MOTION[pref].badge;
    if (changed) {
      root.classList.toggle("no-reveal", isReduced);
      document.querySelectorAll("[data-reveal]").forEach((n) => n.classList.add("is-visible"));
      const code = window.WDIcons.currentSky();
      if (code) setSky(code, { lite: fx.lite, force: true });
    }
  }

  function initMotion() {
    applyMotion(getMotionPref());
    $("motion-toggle").addEventListener("click", () => {
      const order = ["auto", "on", "off"];
      const next = order[(order.indexOf(getMotionPref()) + 1) % 3];
      try { localStorage.setItem(LS.motion, next); } catch { /* tryb prywatny */ }
      applyMotion(next);
      toast(MOTION[next].label + (next === "auto" && reduceMq.matches ? " - system prosi o ograniczenie ruchu" : ""), "ok");
    });
    reduceMq.addEventListener("change", () => { if (getMotionPref() === "auto") applyMotion("auto"); });
    // Podpowiedz: system ma wylaczone animacje, a uzytkownik nic nie wybral
    if (getMotionPref() === "auto" && reduceMq.matches) {
      let shown = false;
      try { shown = sessionStorage.getItem("wd.motionHint") === "1"; sessionStorage.setItem("wd.motionHint", "1"); } catch { /* */ }
      if (!shown) setTimeout(() => toast("Twój system ma wyłączone animacje, więc strona jest statyczna. Możesz je włączyć przyciskiem ✦ obok motywu.", "warn"), 1500);
    }
  }

  // ================================================================== efekty / wydajnosc
  const fx = { lite: false };

  function initFx() {
    // Slaby sprzet od razu -> lite; pozniej pomiar plynnosci (brak GPU = wolne klatki).
    const weak = (navigator.hardwareConcurrency || 4) <= 2 || (navigator.deviceMemory || 4) <= 2;
    if (weak) setLite(true);
    document.addEventListener("visibilitychange", () => root.classList.toggle("is-hidden", document.hidden));
  }

  function setLite(on) {
    if (fx.lite === on) return;
    fx.lite = on;
    root.classList.toggle("fx-lite", on);
    const code = window.WDIcons.currentSky();
    if (code) setSky(code, { lite: on, force: true });
  }

  /** Mierzy ~1,5 s klatek po wyrenderowaniu animacji; srednio < ~35 fps -> tryb lite. */
  function probeFps() {
    if (fx.lite || reduced() || document.hidden) return;
    let frames = 0, start = 0;
    const tick = (t) => {
      if (!start) start = t;
      frames++;
      if (t - start < 1500) return requestAnimationFrame(tick);
      const fps = (frames * 1000) / (t - start);
      if (fps < 35) setLite(true);
    };
    requestAnimationFrame(tick);
  }

  // ================================================================== przewijanie
  let revealObserver = null;

  function initScroll() {
    const topbar = $("topbar");
    const setHeaderH = () => root.style.setProperty("--header-h", topbar.offsetHeight + "px");
    setHeaderH();
    window.addEventListener("resize", setHeaderH, { passive: true });

    let ticking = false;
    window.addEventListener("scroll", () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => { topbar.classList.toggle("is-scrolled", window.scrollY > 8); ticking = false; });
    }, { passive: true });

    if (reduced()) root.classList.add("no-reveal");
    if (!("IntersectionObserver" in window)) {
      root.classList.add("no-reveal");
    } else {
      revealObserver = new IntersectionObserver((entries) => {
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          e.target.classList.add("is-visible");
          revealObserver.unobserve(e.target);
        });
      }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
      observeReveal(document);

      // scrollspy - podswietlenie aktywnej sekcji w nawigacji
      const links = document.querySelectorAll(".section-nav a");
      const spy = new IntersectionObserver((entries) => {
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          links.forEach((a) => a.classList.toggle("is-active", a.dataset.nav === e.target.id));
        });
      }, { rootMargin: "-45% 0px -50% 0px" });
      document.querySelectorAll("main .section").forEach((s) => spy.observe(s));
    }
  }

  function observeReveal(scope) {
    scope.querySelectorAll("[data-reveal]:not(.is-visible)").forEach((n) => {
      if (revealObserver) revealObserver.observe(n); else n.classList.add("is-visible");
    });
  }

  /** Plynne "odliczanie" liczby (temperatura). */
  function countUp(node, to, ms = 700) {
    if (reduced() || fx.lite) { node.textContent = fmtNum(to); node.dataset.value = to; return; }
    const from = Number(node.dataset.value || 0);
    node.dataset.value = to;
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      node.textContent = fmtNum(from + (to - from) * eased);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ================================================================== toast
  let toastTimer = null;
  function toast(message, kind = "error") {
    const t = $("toast");
    t.textContent = message;
    t.className = "toast" + (kind === "warn" ? " is-warn" : kind === "ok" ? " is-ok" : "");
    t.hidden = false;
    t.style.animation = "none"; void t.offsetWidth; t.style.animation = ""; // restart animacji wejscia
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
  }

  // ================================================================== API
  function clientId() {
    let id = null;
    try { id = localStorage.getItem(LS.client); } catch { /* tryb prywatny */ }
    if (!id) {
      id = (crypto.randomUUID && crypto.randomUUID()) ||
        "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
          (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
      try { localStorage.setItem(LS.client, id); } catch { /* tryb prywatny */ }
    }
    return id;
  }

  class ApiError extends Error {
    constructor(message, status, code) { super(message); this.status = status; this.code = code; }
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
      if (!navigator.onLine) throw new ApiError("Brak połączenia z internetem. Sprawdź sieć i spróbuj ponownie.", 0, "offline");
      if (e.name === "AbortError") throw new ApiError("Serwer nie odpowiada. Spróbuj ponownie za chwilę.", 0, "timeout");
      throw new ApiError("Nie udało się połączyć z serwerem. Spróbuj ponownie.", 0, "network");
    } finally {
      clearTimeout(timer);
    }
    if (resp.status === 204) return null;
    let data = null;
    try { data = await resp.json(); } catch { /* pusta odpowiedz bramki */ }
    if (!resp.ok) {
      if (resp.status === 429 && !(data && data.error)) {
        throw new ApiError("Serwis jest chwilowo niedostępny lub przeciążony. Spróbuj za chwilę.", 429, "rate_limited");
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

  // ================================================================== stan
  const state = { current: null, lastAttempt: null, favorites: [], hasData: false };

  // ================================================================== podpowiedzi (combobox)
  const sug = { items: [], active: -1, timer: null, ctrl: null, seq: 0 };
  const input = () => $("city-input");

  function toPlaces(cities) {
    const count = {};
    cities.forEach((c) => { const k = c.name + "|" + c.country; count[k] = (count[k] || 0) + 1; });
    return cities.map((c) => {
      const ambiguous = count[c.name + "|" + c.country] > 1 && c.state;
      return {
        label: [c.name, ambiguous ? c.state : null, countryName(c.country)].filter(Boolean).join(", "),
        name: c.name, sub: [c.state, countryName(c.country)].filter(Boolean).join(", "),
        country: c.country, lat: c.lat, lon: c.lon,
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
    if (q.length < SUGGEST_MIN_LEN) {
      sug.items = [];
      if (q.length > 0) renderSuggestions(`Wpisz co najmniej ${SUGGEST_MIN_LEN} litery…`); else closeSuggestions();
      return;
    }
    sug.timer = setTimeout(() => fetchSuggestions(q), SUGGEST_DEBOUNCE_MS);
  }

  async function fetchSuggestions(q) {
    if (sug.ctrl) sug.ctrl.abort();
    sug.ctrl = new AbortController();
    const seq = ++sug.seq;
    if (!sug.items.length) renderSuggestions("Szukam…");
    try {
      const places = toPlaces(await getCities(q, sug.ctrl.signal));
      if (seq !== sug.seq) return;
      sug.items = places;
      sug.active = -1;
      if (document.activeElement === input()) renderSuggestions(places.length ? null : "Brak pasujących miast");
    } catch (e) {
      if (e.code === "aborted" || seq !== sug.seq) return;
      sug.items = [];
      if (e.code === "invalid_city") renderSuggestions("Nazwa zawiera niedozwolone znaki");
      else closeSuggestions();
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
    input().value = "";
    input().blur();
    sug.items = [];
    closeSuggestions();
    showPlace(place, { scrollTop: true });
  }

  async function submitSearch() {
    const q = input().value.trim().replace(/\s+/g, " ");
    if (!q) return;
    if (sug.items.length) return choose(sug.items[Math.max(sug.active, 0)]);
    clearTimeout(sug.timer);
    setBusy(true);
    try {
      if (sug.ctrl) sug.ctrl.abort();
      const places = toPlaces(await getCities(q));
      if (!places.length) throw new ApiError(`Nie znaleziono miasta „${q}”.`, 404, "city_not_found");
      choose(places[0]);
    } catch (e) {
      setBusy(false);
      toast(e.message, e.status === 429 || e.status === 404 ? "warn" : "error");
    }
  }

  function setBusy(busy) {
    const btn = $("search-btn");
    btn.disabled = busy;
    btn.classList.toggle("is-busy", busy);
  }

  // ================================================================== hero: stany
  function heroState(name) {
    const hero = $("hero");
    hero.classList.toggle("is-loading", name === "loading");
    hero.setAttribute("aria-busy", String(name === "loading"));
    hero.querySelector(".hero__loading").hidden = name !== "loading";
    hero.querySelector(".hero__error").hidden = name !== "error";
    hero.querySelector(".hero__content").hidden = name !== "content";
  }

  function showError(err) {
    $("hero-error-msg").textContent = err.message;
    $("hero-error-icon").replaceChildren(svgEl(iconSvg(err.code === "city_not_found" ? "50d" : "11d")));
    heroState("error");
  }

  // ================================================================== render: teraz
  function renderCurrent(place, data) {
    const { city, current, daily } = data;
    $("cur-city").textContent = place.label || (city.country ? `${city.name}, ${countryName(city.country)}` : city.name);
    $("cur-time").textContent = fmtDateTime.format(new Date(current.time));
    $("cur-desc").textContent = cap(current.description);
    const today = daily && daily[0];
    $("cur-range").textContent = today ? `Dziś: ${fmtNum(today.tempMin)}° / ${fmtNum(today.tempMax)}°` : "";
    $("cur-icon").replaceChildren(svgEl(iconSvg(current.icon)));
    $("cur-feels").textContent = fmtNum(current.feelsLike) + " °C";
    $("cur-humidity").textContent = fmtNum(current.humidity) + " %";
    $("cur-pressure").textContent = fmtNum(current.pressure) + " hPa";
    $("cur-wind").textContent = fmtNum(current.windSpeed, 1) + " m/s" + windDir(current.windDeg);
    // strzalka pokazuje, DOKAD wieje wiatr (deg = skad wieje)
    if (current.windDeg !== null && current.windDeg !== undefined) {
      $("cur-wind-arrow").style.transform = `rotate(${(current.windDeg + 180) % 360}deg)`;
    }
    $("cur-meta").textContent = (data.cached ? "Dane z pamięci podręcznej (odświeżane co 10 min)."
      : "Zaktualizowano o " + fmtTime.format(new Date(data.fetchedAt || current.time)) + ".") + " Godziny wg czasu polskiego.";
    heroState("content");
    countUp($("cur-temp"), current.temp);
    updateFavToggle();
    setSky(current.icon, { lite: fx.lite });
  }

  // ================================================================== render: 24 h
  function renderHourly(hourly) {
    const track = $("hourly");
    const temps = hourly.map((h) => h.temp);
    const min = Math.min(...temps), max = Math.max(...temps);
    const span = Math.max(1, max - min);
    const W = hourly.length * 100, H = 70, pad = 14;
    const pts = hourly.map((h, i) => [i * 100 + 50, pad + (1 - (h.temp - min) / span) * (H - 2 * pad)]);
    const d = pts.map((p, i) => (i ? "L" : "M") + p[0] + " " + p[1].toFixed(1)).join(" ");

    const NS = "http://www.w3.org/2000/svg";
    const mk = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };
    const svg = mk("svg", { class: "hourly-chart", viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", "aria-hidden": "true" });
    const grad = mk("linearGradient", { id: "hourly-grad", x1: "0", x2: "1", y1: "0", y2: "0" });
    hourly.forEach((h, i) => grad.append(mk("stop", { offset: ((i + 0.5) / hourly.length).toFixed(3), "stop-color": tempColor(h.temp) })));
    const defs = mk("defs", {});
    defs.append(grad);
    const area = mk("path", { class: "area", d: `${d} L${pts[pts.length - 1][0]} ${H} L${pts[0][0]} ${H} Z`, fill: "url(#hourly-grad)" });
    const line = mk("path", { class: "line", d, stroke: "url(#hourly-grad)", "vector-effect": "non-scaling-stroke" });
    svg.append(defs, area, line);

    const cards = hourly.map((h, i) => {
      const c = el("div", "hour" + (i === 0 ? " hour--now" : ""));
      const pop = el("span", "hour__pop");
      pop.append(svgEl('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11z"/></svg>'),
        document.createTextNode(fmtNum(h.pop) + "%"));
      c.append(el("span", "hour__time", i === 0 ? "Teraz" : fmtTime.format(new Date(h.time))),
        svgEl(iconSvg(h.icon)), el("span", "hour__temp", fmtNum(h.temp) + "°"), pop);
      c.title = cap(h.description);
      return c;
    });
    track.replaceChildren(svg, ...cards);

    // animacja "rysowania" linii, gdy sekcja wejdzie w widok
    if (!revealObserver || reduced()) return;
    const len = Math.ceil(line.getTotalLength ? line.getTotalLength() : 1200);
    line.style.setProperty("--len", String(len));
    line.style.strokeDasharray = String(len);
    line.style.strokeDashoffset = String(len);
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      io.disconnect();
      svg.classList.add("is-drawn");
      line.style.strokeDashoffset = "";
    }, { threshold: 0.3 });
    io.observe(track);
    line.addEventListener("animationend", () => { line.style.strokeDasharray = ""; }, { once: true });
  }

  // ================================================================== render: 5 dni
  function renderDaily(daily) {
    const gMin = Math.min(...daily.map((d) => d.tempMin));
    const gMax = Math.max(...daily.map((d) => d.tempMax));
    const span = Math.max(1, gMax - gMin);
    const today = todayIso();
    $("daily").replaceChildren(...daily.map((d, i) => {
      const li = el("li", "day");
      li.setAttribute("data-reveal", "");
      li.style.setProperty("--i", String(i));
      const name = el("span", "day__name", d.date === today ? "Dziś" : cap(fmtWeekday.format(dayDate(d.date))));
      name.append(el("small", null, fmtShortDate.format(dayDate(d.date))));
      const range = el("div", "range");
      const track = el("div", "range__track");
      const fill = el("div", "range__fill");
      fill.style.setProperty("--from", ((d.tempMin - gMin) / span * 100).toFixed(1) + "%");
      fill.style.setProperty("--to", ((d.tempMax - gMin) / span * 100).toFixed(1) + "%");
      fill.style.setProperty("--c1", tempColor(d.tempMin));
      fill.style.setProperty("--c2", tempColor(d.tempMax));
      track.append(fill);
      range.append(el("span", "range__min", fmtNum(d.tempMin) + "°"), track, el("span", "range__max", fmtNum(d.tempMax) + "°"));
      li.append(name, svgEl(iconSvg(d.icon)), el("span", "day__desc", cap(d.description)),
        el("span", "day__pop", d.pop ? "☂ " + fmtNum(d.pop) + "%" : ""), range);
      return li;
    }));
    observeReveal($("daily"));
  }

  // ================================================================== skeletony (nigdy pustych danych)
  function renderSkeletons() {
    $("hero-loader").replaceChildren(svgEl(LOADER_SVG));
    $("hourly").replaceChildren(...Array.from({ length: 8 }, () => {
      const c = el("div", "hour");
      c.append(el("span", "skeleton sk-text"), el("span", "skeleton sk-circle"), el("span", "skeleton sk-text"));
      return c;
    }));
    $("daily").replaceChildren(...Array.from({ length: 5 }, () => {
      const li = el("li", "day");
      li.append(el("span", "skeleton sk-text"), el("span", "skeleton sk-circle"), el("span", "skeleton sk-text"),
        el("span"), el("span", "skeleton sk-text"));
      return li;
    }));
  }

  function favSkeletons(n) {
    $("fav-empty").hidden = true;
    $("fav-grid").replaceChildren(...Array.from({ length: n }, () => {
      const li = el("li", "card fav fav--skeleton");
      li.append(el("span", "skeleton sk-text"), el("span", "skeleton sk-big"));
      return li;
    }));
  }

  // ================================================================== przeplyw: pokaz miejsce
  let showSeq = 0;

  async function showPlace(place, { scrollTop = false } = {}) {
    const seq = ++showSeq;
    state.lastAttempt = place;
    setBusy(true);
    // pierwsze ladowanie: loader od razu; kolejne: stare dane zostaja, loader dopiero po 250 ms
    const loaderTimer = setTimeout(() => { if (seq === showSeq) heroState("loading"); }, state.hasData ? 250 : 0);
    if (scrollTop) window.scrollTo({ top: 0, behavior: reduced() ? "auto" : "smooth" });
    try {
      const data = await getWeather(place);
      if (seq !== showSeq) return;
      clearTimeout(loaderTimer);
      state.current = { label: place.label, lat: place.lat, lon: place.lon };
      state.hasData = true;
      try { localStorage.setItem(LS.last, JSON.stringify(state.current)); } catch { /* tryb prywatny */ }
      renderCurrent(place, data);
      renderHourly(data.hourly);
      renderDaily(data.daily);
      setTimeout(probeFps, 400);
    } catch (e) {
      if (seq !== showSeq) return;
      clearTimeout(loaderTimer);
      if (state.hasData) {
        heroState("content"); // poprzednie dane zostaja, blad jako komunikat
        toast(e.message, e.status === 429 || e.status === 404 ? "warn" : "error");
      } else {
        showError(e);
      }
    } finally {
      if (seq === showSeq) setBusy(false);
    }
  }

  // ================================================================== ulubione
  function updateFavToggle() {
    if (!state.current) return;
    const isFav = state.favorites.some((f) => f.id === favId(state.current));
    const btn = $("fav-toggle");
    btn.setAttribute("aria-pressed", String(isFav));
    btn.querySelector(".fav-btn__label").textContent = isFav ? "W ulubionych" : "Dodaj do ulubionych";
  }

  async function loadFavorites({ skeleton = true } = {}) {
    if (skeleton) favSkeletons(Math.max(1, Math.min(state.favorites.length || 2, 4)));
    try {
      state.favorites = await listFavorites();
    } catch (e) {
      toast("Nie udało się wczytać ulubionych: " + e.message);
      state.favorites = [];
    }
    renderFavorites();
    updateFavToggle();
  }

  function renderFavorites() {
    $("fav-empty").hidden = state.favorites.length > 0;
    if (!state.favorites.length) observeReveal(document);
    $("fav-grid").replaceChildren(...state.favorites.map((f, i) => {
      const place = { label: f.city, lat: f.lat, lon: f.lon };
      const li = el("li", "card fav");
      li.setAttribute("data-reveal", "");
      li.style.setProperty("--i", String(i % 6));
      li.tabIndex = 0;
      li.setAttribute("role", "button");
      li.setAttribute("aria-label", "Pokaż pogodę: " + f.city);

      const remove = el("button", "fav__remove");
      remove.type = "button";
      remove.title = "Usuń z ulubionych";
      remove.setAttribute("aria-label", "Usuń " + f.city + " z ulubionych");
      remove.append(svgEl('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'));
      remove.addEventListener("click", (ev) => { ev.stopPropagation(); removeFav(f.id, li); });

      const temp = el("span", "fav__temp skeleton sk-text");
      const desc = el("span", "fav__desc");
      const iconSlot = el("span", "skeleton sk-circle");
      li.append(remove, el("span", "fav__name", f.city), temp, iconSlot, desc);

      const open = () => showPlace(place, { scrollTop: true });
      li.addEventListener("click", open);
      li.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(); } });

      getWeather(place).then((d) => {
        temp.className = "fav__temp";
        temp.textContent = fmtNum(d.current.temp) + "°";
        desc.textContent = cap(d.current.description);
        iconSlot.replaceWith(svgEl(iconSvg(d.current.icon)));
      }).catch((e) => {
        li.classList.add("is-error");
        temp.className = "fav__temp";
        temp.textContent = e.message;
        iconSlot.remove();
      });
      return li;
    }));
    observeReveal($("fav-grid"));
  }

  async function removeFav(id, node) {
    try {
      if (node && !reduced()) {
        node.style.transition = "opacity .25s, transform .25s";
        node.style.opacity = "0";
        node.style.transform = "scale(.95)";
      }
      await removeFavorite(id);
      state.favorites = state.favorites.filter((f) => f.id !== id);
      setTimeout(() => { renderFavorites(); updateFavToggle(); }, node ? 220 : 0);
    } catch (e) {
      if (node) { node.style.opacity = ""; node.style.transform = ""; }
      toast(e.message);
    }
  }

  async function toggleCurrentFavorite() {
    if (!state.current) return;
    const id = favId(state.current);
    if (state.favorites.some((f) => f.id === id)) return removeFav(id, null);
    const btn = $("fav-toggle");
    btn.disabled = true;
    try {
      await addFavorite(state.current);
      await loadFavorites({ skeleton: false });
      toast("Dodano do ulubionych", "ok");
    } catch (e) {
      toast(e.message, e.status === 409 ? "warn" : "error");
    } finally {
      btn.disabled = false;
    }
  }

  // ================================================================== init
  function init() {
    initTheme();
    initFx();
    initMotion();
    initScroll();
    renderSkeletons();

    $("search-form").addEventListener("submit", (ev) => { ev.preventDefault(); submitSearch(); });
    input().addEventListener("input", onInput);
    input().addEventListener("keydown", onKeyDown);
    input().addEventListener("blur", () => setTimeout(closeSuggestions, 120));
    input().addEventListener("focus", () => { if (sug.items.length) renderSuggestions(); });
    $("fav-toggle").addEventListener("click", toggleCurrentFavorite);
    $("fav-refresh").addEventListener("click", () => loadFavorites());
    $("hero-retry").addEventListener("click", () => showPlace(state.lastAttempt || DEFAULT_PLACE));
    window.addEventListener("offline", () => toast("Utracono połączenie z internetem.", "warn"));
    window.addEventListener("online", () => toast("Połączenie przywrócone.", "ok"));

    if (!API_URL) {
      showError(new ApiError("Brak konfiguracji adresu API. Uzupełnij plik config.js (patrz config.example.js).", 0, "no_config"));
      return;
    }
    let start = DEFAULT_PLACE;
    try {
      const last = JSON.parse(localStorage.getItem(LS.last) || "null");
      if (last && last.label) start = last;
    } catch { /* uszkodzony wpis */ }
    showPlace(start);
    loadFavorites();
  }

  init();
})();
