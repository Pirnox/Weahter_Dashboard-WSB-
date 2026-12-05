"""Lambda `weather`:
  GET /weather?lat=<..>&lon=<..>   (zalecane - jednoznaczne, z podpowiedzi)
  GET /weather?city=<nazwa>        (fallback - pierwsze trafienie OWM)
  GET /cities?q=<prefiks>          (podpowiedzi miast - Open-Meteo Geocoding API, cache 24 h)

Podpowiedzi z Open-Meteo, bo OWM Geocoding szuka tylko pelnych nazw ("Katow" -> nic) - README D11.

Przeplyw (README, sekcja 5):
  1. walidacja parametru `city`,
  2. cache-aside w DynamoDB (WeatherCache, swiezosc CACHE_TTL_SECONDS, domyslnie 10 min),
  3. przy braku w cache: klucz z SSM -> OpenWeatherMap (current + forecast 5d/3h) -> zapis w cache,
  4. zwrot uproszczonego JSON-a (F2, F3, F4) albo czytelnego bledu (F5).
"""
from __future__ import annotations

import json
import logging
import os
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import boto3

logger = logging.getLogger()
logger.setLevel(os.environ.get("LOG_LEVEL", "INFO"))

OWM_BASE_URL = "https://api.openweathermap.org"
OWM_TIMEOUT_SECONDS = 4
DISPLAY_TZ = ZoneInfo("Europe/Warsaw")
HOURLY_POINTS = 8   # 8 x 3 h = cala doba (README D3)
DAILY_DAYS = 5
GEO_URL = "https://geocoding-api.open-meteo.com/v1/search"
GEO_LIMIT = 5
GEO_FETCH = 10      # pobieramy wiecej, po deduplikacji zostaje GEO_LIMIT
GEO_MIN_LEN = 3     # Open-Meteo: 2 znaki = tylko dokladne nazwy, od 3 wyszukiwanie po fragmencie

# Litery (dowolny alfabet), spacje, myslnik, apostrof, kropka; opcjonalnie ",KK" (kod kraju).
CITY_RE = re.compile(r"^[^\W\d_](?:[^\W\d_]|[\s\-'.])*(?:,\s*[A-Za-z]{2})?$")
CITY_MAX_LEN = 85

# Leniwie inicjalizowane klienty i cache klucza (przezywaja miedzy wywolaniami w tym samym kontenerze).
_dynamodb_table = None
_ssm_client = None
_api_key: str | None = None


class ApiError(Exception):
    """Blad z gotowym kodem HTTP i komunikatem dla uzytkownika."""

    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


# --------------------------------------------------------------------------- helpers

def _response(status: int, body: dict, extra_headers: dict | None = None) -> dict:
    headers = {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"}
    if extra_headers:
        headers.update(extra_headers)
    return {"statusCode": status, "headers": headers, "body": json.dumps(body, ensure_ascii=False)}


def _error(err: ApiError) -> dict:
    return _response(err.status, {"error": err.code, "message": err.message})


def _log(level: int, msg: str, **fields) -> None:
    logger.log(level, json.dumps({"msg": msg, **fields}, ensure_ascii=False, default=str))


def validate_city(raw: str | None) -> str:
    """Zwraca oczyszczona nazwe miasta albo rzuca ApiError(400)."""
    if raw is None or not raw.strip():
        raise ApiError(400, "missing_city", "Podaj nazwę miasta.")
    city = " ".join(unicodedata.normalize("NFC", raw).split())
    if len(city) > CITY_MAX_LEN or not CITY_RE.match(city):
        raise ApiError(400, "invalid_city", "Nazwa miasta zawiera niedozwolone znaki.")
    return city


def cache_key(city: str) -> str:
    return "weather#" + city.casefold().replace(", ", ",")


def parse_coords(lat_raw: str | None, lon_raw: str | None) -> tuple[float, float]:
    """Zwraca (lat, lon) zaokraglone do 2 miejsc (~1 km) albo rzuca ApiError(400)."""
    try:
        lat, lon = float(lat_raw), float(lon_raw)
    except (TypeError, ValueError):
        raise ApiError(400, "invalid_coords", "Niepoprawne współrzędne.") from None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ApiError(400, "invalid_coords", "Niepoprawne współrzędne.")
    return round(lat, 2), round(lon, 2)


def coords_key(lat: float, lon: float) -> str:
    return f"weather#@{lat:.2f},{lon:.2f}"


def _table():
    global _dynamodb_table
    if _dynamodb_table is None:
        _dynamodb_table = boto3.resource("dynamodb").Table(os.environ["WEATHER_CACHE_TABLE"])
    return _dynamodb_table


def _get_api_key() -> str:
    global _ssm_client, _api_key
    if _api_key is None:
        if _ssm_client is None:
            _ssm_client = boto3.client("ssm")
        resp = _ssm_client.get_parameter(Name=os.environ["OWM_API_KEY_PARAM"], WithDecryption=True)
        _api_key = resp["Parameter"]["Value"]
    return _api_key


# --------------------------------------------------------------------------- cache

def read_cache(key: str, now: int) -> dict | None:
    item = _table().get_item(Key={"cacheKey": key}).get("Item")
    # DynamoDB TTL kasuje z opoznieniem - swiezosc sprawdzamy sami (README D4).
    if item and int(item.get("expiresAt", 0)) > now:
        return json.loads(item["payload"])
    return None


def write_cache(key: str, payload, now: int, ttl: int | None = None) -> None:
    if ttl is None:
        ttl = int(os.environ.get("CACHE_TTL_SECONDS", "600"))
    try:
        _table().put_item(
            Item={
                "cacheKey": key,
                "payload": json.dumps(payload, ensure_ascii=False),
                "fetchedAt": now,
                "expiresAt": now + ttl,
            }
        )
    except Exception as exc:  # cache jest optymalizacja - jego awaria nie moze psuc odpowiedzi
        _log(logging.WARNING, "cache_write_failed", error=str(exc))


# --------------------------------------------------------------------------- OpenWeatherMap

def _owm_get(path: str, params: dict) -> dict:
    query = urllib.parse.urlencode({**params, "appid": _get_api_key(), "units": "metric", "lang": "pl"})
    url = f"{OWM_BASE_URL}/{path}?{query}"
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(url, timeout=OWM_TIMEOUT_SECONDS) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        _log(logging.WARNING, "owm_http_error", path=path, status=exc.code)
        if exc.code == 404:
            raise ApiError(404, "city_not_found", "Nie znaleziono takiego miasta.") from exc
        if exc.code == 429:
            raise ApiError(429, "rate_limited", "Przekroczono limit zapytań do serwisu pogodowego. Spróbuj za chwilę.") from exc
        if exc.code == 401:
            _log(logging.ERROR, "owm_invalid_api_key")
            raise ApiError(500, "config_error", "Błąd konfiguracji serwisu pogodowego.") from exc
        raise ApiError(502, "upstream_error", "Serwis pogodowy jest chwilowo niedostępny.") from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        _log(logging.WARNING, "owm_unreachable", path=path, error=str(exc))
        raise ApiError(504, "upstream_timeout", "Serwis pogodowy nie odpowiada. Spróbuj ponownie.") from exc
    finally:
        _log(logging.INFO, "owm_call", path=path, ms=round((time.perf_counter() - started) * 1000))
    return data


def fetch_weather(query: dict) -> dict:
    """query: {"q": "Krakow"} albo {"lat": 50.06, "lon": 19.94}."""
    current = _owm_get("data/2.5/weather", query)
    # Prognoza dla tych samych wspolrzednych/ID co pogoda biezaca -> to samo miejsce.
    if "lat" in query:
        forecast = _owm_get("data/2.5/forecast", {"lat": query["lat"], "lon": query["lon"]})
    else:
        forecast = _owm_get("data/2.5/forecast", {"id": current["id"]})
    return build_payload(current, forecast)


def _geo_get(q: str) -> dict:
    url = GEO_URL + "?" + urllib.parse.urlencode({"name": q, "count": GEO_FETCH, "language": "pl", "format": "json"})
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(url, timeout=OWM_TIMEOUT_SECONDS) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        _log(logging.WARNING, "geo_http_error", status=exc.code)
        if exc.code == 429:
            raise ApiError(429, "rate_limited", "Zbyt wiele zapytań o podpowiedzi. Spróbuj za chwilę.") from exc
        raise ApiError(502, "upstream_error", "Podpowiedzi miast są chwilowo niedostępne.") from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        _log(logging.WARNING, "geo_unreachable", error=str(exc))
        raise ApiError(504, "upstream_timeout", "Serwis podpowiedzi nie odpowiada.") from exc
    finally:
        _log(logging.INFO, "geo_call", ms=round((time.perf_counter() - started) * 1000))


def geocode(q: str) -> list[dict]:
    """Podpowiedzi miast (Open-Meteo, language=pl): nazwa PL, region PL, kod kraju, wspolrzedne.
    Kolejnosc z Open-Meteo (trafnosc + populacja). Bez duplikatow (te same wsp. lub nazwa+region+kraj)."""
    out, seen = [], set()
    for g in _geo_get(q).get("results") or []:
        if g.get("latitude") is None or g.get("longitude") is None or not g.get("name"):
            continue
        lat, lon = round(g["latitude"], 2), round(g["longitude"], 2)
        dedup = (g["name"].casefold(), g.get("country_code"), g.get("admin1"))
        if (lat, lon) in seen or dedup in seen:
            continue
        seen.update({(lat, lon), dedup})
        out.append({"name": g["name"], "state": g.get("admin1"), "country": g.get("country_code"),
                    "population": g.get("population"), "lat": lat, "lon": lon})
        if len(out) == GEO_LIMIT:
            break
    return out


# --------------------------------------------------------------------------- transformacja

def _iso(ts: int) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).astimezone(DISPLAY_TZ).isoformat()


def _cond(entry: dict) -> dict:
    w = (entry.get("weather") or [{}])[0]
    return {"description": w.get("description", ""), "icon": w.get("icon", "")}


def build_payload(current: dict, forecast: dict) -> dict:
    main = current["main"]
    wind = current.get("wind", {})
    items = forecast.get("list", [])

    hourly = [
        {
            "time": _iso(e["dt"]),
            "temp": round(e["main"]["temp"], 1),
            "feelsLike": round(e["main"]["feels_like"], 1),
            "pop": round(e.get("pop", 0) * 100),
            "windSpeed": e.get("wind", {}).get("speed"),
            **_cond(e),
        }
        for e in items[:HOURLY_POINTS]
    ]

    days: OrderedDict[str, list] = OrderedDict()
    for e in items:
        local = datetime.fromtimestamp(e["dt"], tz=timezone.utc).astimezone(DISPLAY_TZ)
        days.setdefault(local.date().isoformat(), []).append((local, e))

    daily = []
    for date, entries in list(days.items())[:DAILY_DAYS]:
        # Ikona/opis dnia: wpis najblizszy 12:00 czasu lokalnego.
        midday = min(entries, key=lambda le: abs(le[0].hour - 12))[1]
        daily.append(
            {
                "date": date,
                "tempMin": round(min(e["main"]["temp_min"] for _, e in entries), 1),
                "tempMax": round(max(e["main"]["temp_max"] for _, e in entries), 1),
                "pop": round(max(e.get("pop", 0) for _, e in entries) * 100),
                **_cond(midday),
            }
        )

    return {
        "city": {
            "id": current.get("id"),
            "name": current.get("name"),
            "country": current.get("sys", {}).get("country"),
            "lat": current.get("coord", {}).get("lat"),
            "lon": current.get("coord", {}).get("lon"),
        },
        "current": {
            "time": _iso(current["dt"]),
            "temp": round(main["temp"], 1),
            "feelsLike": round(main["feels_like"], 1),
            "humidity": main.get("humidity"),
            "pressure": main.get("pressure"),
            "windSpeed": wind.get("speed"),
            "windDeg": wind.get("deg"),
            **_cond(current),
        },
        "hourly": hourly,
        "daily": daily,
        "timezone": "Europe/Warsaw",
    }


# --------------------------------------------------------------------------- handler

def handle_weather(params: dict) -> dict:
    started = time.perf_counter()
    if params.get("lat") is not None or params.get("lon") is not None:
        lat, lon = parse_coords(params.get("lat"), params.get("lon"))
        key, query, label = coords_key(lat, lon), {"lat": lat, "lon": lon}, f"@{lat},{lon}"
    else:
        city = validate_city(params.get("city"))
        key, query, label = cache_key(city), {"q": city}, city
    now = int(time.time())

    payload = read_cache(key, now)
    hit = payload is not None
    if not hit:
        payload = fetch_weather(query)
        payload["fetchedAt"] = _iso(now)
        write_cache(key, payload, now)

    _log(logging.INFO, "weather_ok", query=label, cache="HIT" if hit else "MISS",
         ms=round((time.perf_counter() - started) * 1000))
    return _response(200, {**payload, "cached": hit}, {"X-Cache": "HIT" if hit else "MISS"})


def handle_cities(params: dict) -> dict:
    q = params.get("q")
    if q is None or len(q.strip()) < GEO_MIN_LEN:
        return _response(200, {"cities": []})
    q = validate_city(q)
    # "geo2#": wersja zrodla danych (Open-Meteo); zmiana zrodla/formatu = nowy prefiks -> stary cache ignorowany
    key, now = "geo2#" + q.casefold(), int(time.time())
    cities = read_cache(key, now)
    hit = cities is not None
    if not hit:
        cities = geocode(q)
        write_cache(key, cities, now, ttl=int(os.environ.get("GEO_CACHE_TTL_SECONDS", "86400")))
    return _response(200, {"cities": cities}, {"X-Cache": "HIT" if hit else "MISS"})


def lambda_handler(event, context):
    params = event.get("queryStringParameters") or {}
    route = event.get("routeKey", "GET /weather")
    try:
        if route == "GET /cities":
            return handle_cities(params)
        return handle_weather(params)
    except ApiError as err:
        _log(logging.INFO if err.status < 500 else logging.ERROR, "weather_error",
             code=err.code, status=err.status, route=route, city=params.get("city") or params.get("q"))
        return _error(err)
    except Exception:
        logger.exception("weather_unhandled")
        return _error(ApiError(500, "internal_error", "Wystąpił nieoczekiwany błąd. Spróbuj ponownie."))
