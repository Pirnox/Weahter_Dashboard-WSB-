/* Ustawia motyw PRZED narysowaniem strony (bez "migniecia" jasnego tla).
 * Osobny plik, bo CSP (script-src 'self') blokuje skrypty inline.
 * wd.theme:  "auto" (wg systemu) | "light" | "dark"
 * wd.motion: "auto" (wg systemowego "ogranicz ruch") | "on" | "off"
 */
(function () {
  var pref = "auto", motion = "auto";
  try {
    pref = localStorage.getItem("wd.theme") || "auto";
    motion = localStorage.getItem("wd.motion") || "auto";
  } catch (e) { /* tryb prywatny */ }
  var mm = function (q) { return !!(window.matchMedia && window.matchMedia(q).matches); };
  var dark = pref === "dark" || (pref === "auto" && mm("(prefers-color-scheme: dark)"));
  var reduced = motion === "off" || (motion === "auto" && mm("(prefers-reduced-motion: reduce)"));
  var root = document.documentElement;
  root.setAttribute("data-theme", dark ? "dark" : "light");
  root.setAttribute("data-theme-pref", pref);
  root.setAttribute("data-motion", reduced ? "reduced" : "full");
  root.setAttribute("data-motion-pref", motion);
  root.classList.add("js");
})();
