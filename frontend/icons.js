/* Animowane ikony pogody (SVG) i animowane tlo nieba.
 *
 * Wydajnosc (dziala bez akceleracji GPU):
 *  - animujemy wylacznie transform i opacity (zadnych filtrow/blur/box-shadow w animacjach),
 *  - liczba czasteczek tla ograniczona, w trybie "lite" jeszcze mniejsza,
 *  - SVG to statyczne szablony (bez danych z API) -> bezpieczne innerHTML; zadnych atrybutow style (CSP).
 */
(function () {
  "use strict";

  // ------------------------------------------------------------------ elementy ikon (viewBox 0 0 64 64)
  const RAYS = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    const p = (r) => [(32 + r * Math.cos(a)).toFixed(1), (32 + r * Math.sin(a)).toFixed(1)];
    const [x1, y1] = p(16), [x2, y2] = p(22);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  }).join("");

  const CLOUD_D = "M18 46a10 10 0 0 1 0-20 14 14 0 0 1 26.5-4 11 11 0 0 1 1.5 24z";

  const sun = (t = "") =>
    `<g transform="${t}"><g class="wi-rays">${RAYS}</g><circle class="wi-sun" cx="32" cy="32" r="11"/></g>`;
  const moon = (t = "") =>
    `<g transform="${t}"><path class="wi-moon" d="M44 40.5A17 17 0 0 1 23.5 16 17 17 0 1 0 44 40.5z"/></g>`;
  const stars = () =>
    `<path class="wi-star s1" d="M50 14l1.2 2.8 2.8 1.2-2.8 1.2L50 22l-1.2-2.8-2.8-1.2 2.8-1.2z"/>` +
    `<path class="wi-star s2" d="M14 44l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/>`;
  const cloud = (t = "", cls = "") =>
    `<g transform="${t}"><path class="wi-cloud ${cls}" d="${CLOUD_D}"/></g>`;
  const rain = () =>
    `<g class="wi-rain"><line class="wi-drop d1" x1="24" y1="50" x2="22" y2="56"/>` +
    `<line class="wi-drop d2" x1="33" y1="50" x2="31" y2="56"/><line class="wi-drop d3" x1="42" y1="50" x2="40" y2="56"/></g>`;
  const snow = () =>
    `<g class="wi-snow"><circle class="wi-flake f1" cx="23" cy="53" r="2.2"/>` +
    `<circle class="wi-flake f2" cx="33" cy="55" r="2.2"/><circle class="wi-flake f3" cx="43" cy="53" r="2.2"/></g>`;
  const bolt = () => `<polygon class="wi-bolt" points="35,40 27,53 33,53 29,63 41,48 35,48 39,40"/>`;
  const mist = () =>
    `<g class="wi-mist"><line class="m1" x1="12" y1="28" x2="46" y2="28"/>` +
    `<line class="m2" x1="18" y1="37" x2="52" y2="37"/><line class="m3" x1="12" y1="46" x2="44" y2="46"/></g>`;

  const SMALL_SUN = "translate(-2 -4) scale(0.72)";
  const SMALL_MOON = "translate(-1 -3) scale(0.7)";
  const FRONT = "translate(5 5) scale(0.86)";
  const BACK = "translate(-7 -9) scale(0.78)";

  /** Kod ikony OWM (np. "10d") -> markup SVG. Nieznany kod -> chmura. */
  function iconSvg(code) {
    const kind = String(code || "").slice(0, 2);
    const night = String(code || "").endsWith("n");
    let body;
    switch (kind) {
      case "01": body = night ? moon() + stars() : sun(); break;
      case "02": body = (night ? moon(SMALL_MOON) : sun(SMALL_SUN)) + cloud(FRONT); break;
      case "03": body = cloud("translate(0 1)"); break;
      case "04": body = cloud(BACK, "wi-cloud--back") + cloud(FRONT); break;
      case "09": body = cloud(BACK, "wi-cloud--back") + cloud("translate(4 0) scale(0.88)") + rain(); break;
      case "10": body = (night ? moon(SMALL_MOON) : sun(SMALL_SUN)) + cloud("translate(4 0) scale(0.88)") + rain(); break;
      case "11": body = cloud(BACK, "wi-cloud--back") + cloud("translate(4 -2) scale(0.88)", "wi-cloud--storm") + bolt(); break;
      case "13": body = cloud("translate(2 -2) scale(0.9)") + snow(); break;
      case "50": body = cloud("translate(6 -10) scale(0.6)", "wi-cloud--back") + mist(); break;
      default: body = cloud();
    }
    return `<svg class="wi wi--k${kind || "xx"}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${body}</svg>`;
  }

  /** Animowana ikonka ladowania (slonce za chmura). */
  const LOADER_SVG =
    `<svg class="wi wi-loader" viewBox="0 0 64 64" aria-hidden="true" focusable="false">` +
    `${sun("translate(-2 -4) scale(0.72)")}<g class="wi-loader-cloud">${cloud("translate(5 5) scale(0.86)")}</g></svg>`;

  // ------------------------------------------------------------------ tlo nieba
  function conditionOf(code) {
    const kind = String(code || "").slice(0, 2);
    const time = String(code || "").endsWith("n") ? "night" : "day";
    const cond = { "01": "clear", "02": "partly", "03": "clouds", "04": "clouds", "09": "rain", "10": "rain",
      "11": "thunder", "13": "snow", "50": "mist" }[kind] || "clouds";
    return { cond, time };
  }

  const rnd = (a, b) => a + Math.random() * (b - a);

  function particle(cls, vars) {
    const el = document.createElement("div");
    el.className = cls;
    // CSSOM (element.style) nie jest blokowany przez CSP - w przeciwienstwie do atrybutu style w HTML
    for (const k in vars) el.style.setProperty(k, vars[k]);
    return el;
  }

  function buildLayer(code, lite) {
    const { cond, time } = conditionOf(code);
    const layer = document.createElement("div");
    layer.className = `sky-layer sky--${cond}-${time}`;
    const n = (full, light) => (lite ? light : full);

    if (time === "day" && (cond === "clear" || cond === "partly")) layer.append(particle("p-sun", {}));
    if (time === "night" && (cond === "clear" || cond === "partly")) {
      for (let i = 0; i < n(60, 24); i++) {
        layer.append(particle("p-star", { "--x": rnd(0, 100) + "%", "--y": rnd(0, 70) + "%",
          "--s": rnd(1, 2.6).toFixed(1) + "px", "--dur": rnd(2, 5).toFixed(1) + "s", "--delay": -rnd(0, 5).toFixed(1) + "s" }));
      }
    }
    const clouds = { clear: 0, partly: 3, clouds: 5, rain: 4, thunder: 4, snow: 3, mist: 2 }[cond];
    for (let i = 0; i < n(clouds, Math.ceil(clouds / 2)); i++) {
      const dur = rnd(70, 140);
      layer.append(particle("p-cloud", { "--y": rnd(-4, 45) + "%", "--sc": rnd(0.7, 1.5).toFixed(2),
        "--x": ((i + rnd(0.1, 0.7)) / Math.max(1, clouds) * 100).toFixed(0) + "vw",
        "--dur": dur.toFixed(0) + "s", "--delay": -rnd(0, dur).toFixed(0) + "s", "--a": rnd(0.35, 0.8).toFixed(2) }));
    }
    if (cond === "rain" || cond === "thunder") {
      const wrap = particle("p-rain", {});
      for (let i = 0; i < n(cond === "rain" ? 70 : 55, 24); i++) {
        wrap.append(particle("p-drop", { "--x": rnd(-5, 105) + "%", "--h": rnd(50, 95).toFixed(0) + "px",
          "--dur": rnd(0.55, 1.05).toFixed(2) + "s", "--delay": -rnd(0, 1).toFixed(2) + "s", "--o": rnd(0.25, 0.6).toFixed(2) }));
      }
      layer.append(wrap);
    }
    if (cond === "thunder") layer.append(particle("p-flash", { "--dur": rnd(7, 11).toFixed(1) + "s" }));
    if (cond === "snow") {
      for (let i = 0; i < n(55, 22); i++) {
        layer.append(particle("p-flake", { "--x": rnd(0, 100) + "%", "--s": rnd(3, 8).toFixed(1) + "px",
          "--sway": rnd(-40, 40).toFixed(0) + "px", "--dur": rnd(8, 16).toFixed(1) + "s", "--delay": -rnd(0, 16).toFixed(1) + "s" }));
      }
    }
    if (cond === "mist") {
      for (let i = 0; i < 3; i++) {
        layer.append(particle("p-mist", { "--y": (20 + i * 25) + "%", "--dur": rnd(25, 45).toFixed(0) + "s",
          "--delay": -rnd(0, 40).toFixed(0) + "s" }));
      }
    }
    return layer;
  }

  let currentCode = null;

  /** Ustawia tlo nieba z plynnym przejsciem (crossfade, tylko opacity). */
  function setSky(code, { lite = false, force = false } = {}) {
    const sky = document.getElementById("sky");
    if (!sky || (!force && code === currentCode)) return;
    currentCode = code;
    const old = Array.from(sky.querySelectorAll(".sky-layer"));
    const layer = buildLayer(code, lite);
    sky.append(layer);
    requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add("is-in")));
    setTimeout(() => old.forEach((o) => o.remove()), 1300);
  }

  window.WDIcons = { iconSvg, conditionOf, setSky, LOADER_SVG, currentSky: () => currentCode };
})();
