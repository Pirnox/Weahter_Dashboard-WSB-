"""Lokalny mock API (bez AWS i bez klucza OWM) do pracy nad frontendem.

    .venv/Scripts/python scripts/mock_api.py          # http://localhost:8081
    cd frontend && python -m http.server 8080         # http://localhost:8080

Odpowiedzi /weather budowane sa prawdziwa funkcja build_payload z backend/weather/app.py,
wiec format jest zgodny z kontraktem API. Miasta specjalne: "Nibylandia" -> 404, "Limit" -> 429.
Tryby:
  OFFLINE (domyslnie): /cities z listy CITIES (~60 miast PL + ~40 swiata), pogoda zmyslona.
  ONLINE: ustaw OWM_API_KEY -> /cities i /weather?lat&lon ida do prawdziwego OWM przez kod Lambdy:
      OWM_API_KEY=<klucz> .venv/Scripts/python scripts/mock_api.py
"""
import importlib.util
import json
import os
import pathlib
import time
import unicodedata
import urllib.parse
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("AWS_DEFAULT_REGION", "eu-central-1")
ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("weather_app", ROOT / "backend/weather/app.py")
weather = importlib.util.module_from_spec(spec)
spec.loader.exec_module(weather)
spec = importlib.util.spec_from_file_location("favorites_app", ROOT / "backend/favorites/app.py")
fav = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fav)

# Tryb OFFLINE: statyczna lista (wspolrzedne przyblizone). Tryb ONLINE (zmienna OWM_API_KEY): prawdziwe OWM.
# (nazwa PL, nazwa oryginalna, region, kraj, lat, lon) - format jak z OWM Geocoding po transformacji
_PL = """Warszawa 52.23 21.01|Kraków 50.06 19.94|Łódź 51.76 19.46|Wrocław 51.11 17.03|Poznań 52.41 16.93
Gdańsk 54.35 18.65|Szczecin 53.43 14.55|Bydgoszcz 53.12 18.01|Lublin 51.25 22.57|Białystok 53.13 23.16
Katowice 50.26 19.02|Gdynia 54.52 18.53|Częstochowa 50.81 19.12|Radom 51.40 21.15|Rzeszów 50.04 22.00
Toruń 53.01 18.60|Sosnowiec 50.29 19.10|Kielce 50.87 20.63|Gliwice 50.29 18.67|Olsztyn 53.78 20.48
Zabrze 50.32 18.79|Bielsko-Biała 49.82 19.04|Bytom 50.35 18.92|Zielona Góra 51.94 15.51|Rybnik 50.10 18.55
Ruda Śląska 50.26 18.86|Opole 50.68 17.93|Tychy 50.13 18.97|Gorzów Wielkopolski 52.73 15.24|Elbląg 54.16 19.40
Płock 52.55 19.71|Dąbrowa Górnicza 50.32 19.19|Wałbrzych 50.77 16.28|Włocławek 52.65 19.07|Tarnów 50.01 20.99
Chorzów 50.30 18.95|Koszalin 54.19 16.17|Kalisz 51.76 18.09|Legnica 51.21 16.16|Grudziądz 53.48 18.75
Słupsk 54.46 17.03|Jaworzno 50.20 19.27|Jastrzębie-Zdrój 49.96 18.59|Nowy Sącz 49.62 20.69|Jelenia Góra 50.90 15.73
Siedlce 52.17 22.29|Mysłowice 50.21 19.17|Konin 52.22 18.25|Piła 53.15 16.74|Piotrków Trybunalski 51.40 19.70
Inowrocław 52.80 18.26|Lubin 51.40 16.20|Ostrów Wielkopolski 51.65 17.81|Suwałki 54.10 22.93|Stargard 53.34 15.05
Gniezno 52.53 17.60|Zakopane 49.30 19.95|Sopot 54.44 18.56|Zamość 50.72 23.25|Przemyśl 49.78 22.77"""
_WORLD = [
    ("Waszyngton", "Washington", "District of Columbia", "US", 38.90, -77.04),
    ("Washington", "Washington", "Tyne and Wear", "GB", 54.90, -1.52),
    ("Nowy Jork", "New York", "New York", "US", 40.71, -74.01),
    ("Los Angeles", "Los Angeles", "California", "US", 34.05, -118.24),
    ("Chicago", "Chicago", "Illinois", "US", 41.88, -87.63),
    ("Springfield", "Springfield", "Illinois", "US", 39.80, -89.64),
    ("Springfield", "Springfield", "Missouri", "US", 37.21, -93.29),
    ("Springfield", "Springfield", "Massachusetts", "US", 42.10, -72.59),
    ("Krakow", "Krakow", "Wisconsin", "US", 44.76, -88.24),
    ("Paris", "Paris", "Texas", "US", 33.66, -95.56),
    ("Londyn", "London", "England", "GB", 51.51, -0.13),
    ("London", "London", "Ontario", "CA", 42.98, -81.25),
    ("Paryż", "Paris", "Ile-de-France", "FR", 48.86, 2.35),
    ("Berlin", "Berlin", None, "DE", 52.52, 13.40),
    ("Monachium", "Munich", "Bavaria", "DE", 48.14, 11.58),
    ("Wiedeń", "Vienna", None, "AT", 48.21, 16.37),
    ("Praga", "Prague", None, "CZ", 50.08, 14.44),
    ("Bratysława", "Bratislava", None, "SK", 48.15, 17.11),
    ("Budapeszt", "Budapest", None, "HU", 47.50, 19.04),
    ("Wilno", "Vilnius", None, "LT", 54.69, 25.28),
    ("Kijów", "Kyiv", None, "UA", 50.45, 30.52),
    ("Lwów", "Lviv", "Lviv Oblast", "UA", 49.84, 24.03),
    ("Rzym", "Rome", "Lazio", "IT", 41.90, 12.50),
    ("Madryt", "Madrid", None, "ES", 40.42, -3.70),
    ("Barcelona", "Barcelona", "Catalonia", "ES", 41.39, 2.17),
    ("Lizbona", "Lisbon", None, "PT", 38.72, -9.14),
    ("Amsterdam", "Amsterdam", "North Holland", "NL", 52.37, 4.90),
    ("Bruksela", "Brussels", None, "BE", 50.85, 4.35),
    ("Kopenhaga", "Copenhagen", None, "DK", 55.68, 12.57),
    ("Sztokholm", "Stockholm", None, "SE", 59.33, 18.07),
    ("Oslo", "Oslo", None, "NO", 59.91, 10.75),
    ("Ateny", "Athens", "Attica", "GR", 37.98, 23.73),
    ("Stambuł", "Istanbul", None, "TR", 41.01, 28.98),
    ("Kair", "Cairo", None, "EG", 30.04, 31.24),
    ("Dubaj", "Dubai", None, "AE", 25.20, 55.27),
    ("Tokio", "Tokyo", None, "JP", 35.68, 139.76),
    ("Pekin", "Beijing", None, "CN", 39.90, 116.41),
    ("Sydney", "Sydney", "New South Wales", "AU", -33.87, 151.21),
    ("Rio de Janeiro", "Rio de Janeiro", "Rio de Janeiro", "BR", -22.91, -43.17),
    ("Meksyk", "Mexico City", None, "MX", 19.43, -99.13),
]
CITIES = [(n, n, None, "PL", float(la), float(lo))
          for n, la, lo in (e.strip().rsplit(" ", 2) for e in _PL.replace(chr(10), "|").split("|") if e.strip())] + _WORLD

OWM_KEY = os.environ.get("OWM_API_KEY")
if OWM_KEY:
    weather._api_key = OWM_KEY  # prawdziwy OWM przez kod Lambdy (bez SSM i bez DynamoDB)


def _fold(t: str) -> str:
    t = unicodedata.normalize("NFKD", t.casefold().replace("ł", "l"))
    return "".join(c for c in t if not unicodedata.combining(c))


def search_cities(q: str) -> list[dict]:
    f = _fold(q)
    hits = [c for c in CITIES if _fold(c[0]).startswith(f) or _fold(c[1]).startswith(f)]
    return [{"name": n, "originalName": o, "state": st, "country": cc, "lat": la, "lon": lo}
            for n, o, st, cc, la, lo in hits[:weather.GEO_LIMIT]]


def place_for(lat: float, lon: float):
    for n, o, st, cc, la, lo in CITIES:
        if abs(la - lat) < 0.05 and abs(lo - lon) < 0.05:
            return o, cc
    return f"{lat:.2f},{lon:.2f}", None

ALLOWED_ORIGIN = "http://localhost:8080"
ICONS = ["01d", "02d", "03d", "04d", "10d", "13d"]
DESCS = ["bezchmurnie", "małe zachmurzenie", "zachmurzenie umiarkowane", "pochmurno", "lekki deszcz", "śnieg"]
favorites: dict[str, list[dict]] = {}


def fake_owm(city: str, country: str | None = "PL", lat: float = 50.0, lon: float = 20.0):
    seed = sum(map(ord, city.casefold())) + int(abs(lat) * 10)
    now = int(time.time())
    base = (seed % 25) - 5
    current = {
        "id": seed, "name": city.title(), "dt": now, "coord": {"lat": lat, "lon": lon}, "sys": {"country": country},
        "main": {"temp": base + 0.4, "feels_like": base - 2.1, "humidity": 40 + seed % 50, "pressure": 1000 + seed % 30},
        "wind": {"speed": (seed % 90) / 10, "deg": seed % 360},
        "weather": [{"description": DESCS[seed % 6], "icon": ICONS[seed % 6]}],
    }
    start = now - now % 10800 + 10800
    items = []
    for i in range(40):
        t = base + 4 * ((i % 8) in (3, 4, 5)) - 2 * ((i % 8) in (0, 7)) + (i // 8)
        k = (seed + i) % 6
        items.append({"dt": start + i * 10800, "pop": (k * 17 % 100) / 100, "wind": {"speed": 2.5},
                      "main": {"temp": t, "feels_like": t - 2, "temp_min": t - 1, "temp_max": t + 1},
                      "weather": [{"description": DESCS[k], "icon": ICONS[k]}]})
    return current, {"list": items}


class Handler(BaseHTTPRequestHandler):
    def _send(self, status, body=None):
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Client-Id")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        else:
            self.end_headers()

    def _err(self, status, code, msg):
        self._send(status, {"error": code, "message": msg})

    def do_OPTIONS(self):
        self._send(204)

    def _client(self):
        try:
            return str(uuid.UUID(self.headers.get("X-Client-Id", "")))
        except ValueError:
            return None

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        qs = {k: v[0] for k, v in urllib.parse.parse_qs(url.query).items()}
        if url.path == "/cities":
            q = qs.get("q", "")
            if len(q.strip()) < weather.GEO_MIN_LEN:
                return self._send(200, {"cities": []})
            try:
                weather.validate_city(q)
            except weather.ApiError as e:
                return self._err(e.status, e.code, e.message)
            if _fold(q) == "limit":
                return self._err(429, "rate_limited", "Przekroczono limit zapytań do serwisu pogodowego. Spróbuj za chwilę.")
            if OWM_KEY:
                try:
                    return self._send(200, {"cities": weather.geocode(q)})
                except weather.ApiError as e:
                    return self._err(e.status, e.code, e.message)
            return self._send(200, {"cities": search_cities(q)})
        if url.path == "/weather" and ("lat" in qs or "lon" in qs):
            try:
                lat, lon = weather.parse_coords(qs.get("lat"), qs.get("lon"))
            except weather.ApiError as e:
                return self._err(e.status, e.code, e.message)
            if OWM_KEY:
                try:
                    payload = weather.fetch_weather({"lat": lat, "lon": lon})
                except weather.ApiError as e:
                    return self._err(e.status, e.code, e.message)
                payload.update(fetchedAt=weather._iso(int(time.time())), cached=False)
                return self._send(200, payload)
            name, cc = place_for(lat, lon)
            payload = weather.build_payload(*fake_owm(name, cc, lat, lon))
            payload.update(fetchedAt=weather._iso(int(time.time())), cached=False)
            return self._send(200, payload)
        if url.path == "/weather":
            try:
                city = weather.validate_city(qs.get("city"))
            except weather.ApiError as e:
                return self._err(e.status, e.code, e.message)
            if city.casefold() == "nibylandia":
                return self._err(404, "city_not_found", "Nie znaleziono takiego miasta.")
            if city.casefold() == "limit":
                return self._err(429, "rate_limited", "Przekroczono limit zapytań do serwisu pogodowego. Spróbuj za chwilę.")
            payload = weather.build_payload(*fake_owm(city))
            payload.update(fetchedAt=weather._iso(int(time.time())), cached=False)
            return self._send(200, payload)
        if url.path == "/favorites":
            cid = self._client()
            if not cid:
                return self._err(400, "invalid_client_id", "Brak lub niepoprawny identyfikator klienta (X-Client-Id).")
            return self._send(200, {"favorites": favorites.get(cid, [])})
        self._err(404, "not_found", "Nieznana operacja.")

    def do_POST(self):
        cid = self._client()
        if self.path != "/favorites" or not cid:
            return self._err(400, "invalid_client_id", "Brak lub niepoprawny identyfikator klienta (X-Client-Id).")
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))).decode("utf-8") or "{}")
            if not isinstance(body, dict):
                raise ValueError
        except ValueError:  # obejmuje JSONDecodeError i UnicodeDecodeError
            return self._err(400, "invalid_json", "Niepoprawny format danych (oczekiwano JSON).")
        try:
            if body.get("lat") is not None or body.get("lon") is not None:
                coords = fav.parse_coords(body.get("lat"), body.get("lon"))
                city = fav.validate_label(body.get("city"))
            else:
                coords, city = None, fav.validate_city(body.get("city"))
        except fav.ApiError as e:
            return self._err(e.status, e.code, e.message)
        fid = fav.favorite_id(city, coords)
        lst = favorites.setdefault(cid, [])
        if any(f["id"] == fid for f in lst):
            return self._send(200, {"id": fid, "city": city, "created": False})
        if len(lst) >= fav.MAX_FAVORITES:
            return self._err(409, "too_many_favorites", f"Możesz mieć maksymalnie {fav.MAX_FAVORITES} ulubionych miast.")
        item = {"id": fid, "city": city, "addedAt": int(time.time())}
        if coords:
            item.update(lat=coords[0], lon=coords[1])
        lst.append(item)
        self._send(201, {"id": fid, "city": city, "created": True})

    def do_DELETE(self):
        cid = self._client()
        fid = urllib.parse.unquote(self.path.removeprefix("/favorites/"))
        if cid:
            favorites[cid] = [f for f in favorites.get(cid, []) if f["id"] != fid]
        self._send(204)


if __name__ == "__main__":
    mode = "ONLINE - prawdziwe OpenWeatherMap" if OWM_KEY else f"OFFLINE - {len(CITIES)} przykladowych miast"
    print(f"Mock API [{mode}]: http://localhost:8081  (frontend: http://localhost:8080)", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 8081), Handler).serve_forever()
