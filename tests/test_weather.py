import io
import json
import urllib.error

import pytest

DT = 1765000800  # 2025-12-06 06:00 UTC


def _current():
    return {
        "id": 3094802, "name": "Kraków", "dt": DT,
        "coord": {"lat": 50.06, "lon": 19.94}, "sys": {"country": "PL"},
        "main": {"temp": 1.234, "feels_like": -2.5, "humidity": 80, "pressure": 1012},
        "wind": {"speed": 3.6, "deg": 240},
        "weather": [{"description": "zachmurzenie umiarkowane", "icon": "03d"}],
    }


def _forecast():
    items = []
    for i in range(40):  # 5 dni x 8 punktow co 3 h
        items.append({
            "dt": DT + i * 3 * 3600,
            "main": {"temp": float(i), "feels_like": i - 1.0, "temp_min": i - 0.5, "temp_max": i + 0.5},
            "pop": 0.25, "wind": {"speed": 2.0},
            "weather": [{"description": f"opis {i}", "icon": "01d"}],
        })
    return {"list": items}


def _geo():
    return [
        {"name": "Washington", "local_names": {"pl": "Waszyngton", "en": "Washington"},
         "lat": 38.8950368, "lon": -77.0365427, "country": "US", "state": "District of Columbia"},
        {"name": "Washington", "local_names": {"en": "Washington"},
         "lat": 38.8950001, "lon": -77.0365002, "country": "US", "state": "District of Columbia"},  # duplikat
        {"name": "Washington", "lat": 54.9, "lon": -1.52, "country": "GB", "state": "England"},
    ]


class FakeOWM:
    """Podmienia urllib.request.urlopen; liczy wywolania."""

    def __init__(self, error_code=None, url_error=False):
        self.calls = []
        self.error_code = error_code
        self.url_error = url_error

    def __call__(self, url, timeout=None):
        self.calls.append(url)
        if self.url_error:
            raise urllib.error.URLError("no route")
        if self.error_code:
            raise urllib.error.HTTPError(url, self.error_code, "err", {}, io.BytesIO(b"{}"))
        if "geo/1.0/direct" in url:
            body = _geo()
        elif "/weather?" in url:
            body = _current()
        else:
            body = _forecast()
        return io.BytesIO(json.dumps(body).encode())


def _event(city, route="GET /weather"):
    return {"routeKey": route, "queryStringParameters": None if city is None else {"city": city}}


@pytest.fixture
def owm(weather, monkeypatch):
    fake = FakeOWM()
    monkeypatch.setattr(weather.urllib.request, "urlopen", fake)
    return fake


def test_miss_then_hit(weather, owm):
    r1 = weather.lambda_handler(_event("Kraków"), None)
    assert r1["statusCode"] == 200
    assert r1["headers"]["X-Cache"] == "MISS"
    b = json.loads(r1["body"])
    assert b["city"]["name"] == "Kraków"
    assert b["current"]["temp"] == 1.2
    assert set(b["current"]) >= {"temp", "feelsLike", "humidity", "pressure", "windSpeed", "description"}  # F2
    assert len(b["hourly"]) == 8           # F4: doba w krokach 3 h
    assert 1 <= len(b["daily"]) <= 5       # F3
    assert b["current"]["time"].endswith("+01:00")  # Europe/Warsaw (zima)
    assert len(owm.calls) == 2
    assert "id=3094802" in owm.calls[1]    # prognoza po ID miasta
    assert "appid=test-key" in owm.calls[0]

    # inna wielkosc liter / spacje -> ten sam wpis w cache
    r2 = weather.lambda_handler(_event("  KRAKÓW "), None)
    assert r2["statusCode"] == 200
    assert r2["headers"]["X-Cache"] == "HIT"
    assert json.loads(r2["body"])["cached"] is True
    assert len(owm.calls) == 2


def test_expired_cache_refetches(weather, owm, monkeypatch):
    weather.lambda_handler(_event("Gdańsk"), None)
    real = weather.time.time
    monkeypatch.setattr(weather.time, "time", lambda: real() + 601)
    r = weather.lambda_handler(_event("Gdańsk"), None)
    assert r["headers"]["X-Cache"] == "MISS"
    assert len(owm.calls) == 4


@pytest.mark.parametrize("city,code", [
    (None, "missing_city"), ("   ", "missing_city"), ("Kraków1", "invalid_city"),
    ("<script>", "invalid_city"), ("a" * 86, "invalid_city"), ("x&appid=evil", "invalid_city"),
])
def test_validation(weather, owm, city, code):
    r = weather.lambda_handler(_event(city), None)
    assert r["statusCode"] == 400
    assert json.loads(r["body"])["error"] == code
    assert owm.calls == []


@pytest.mark.parametrize("city", ["Zielona Góra", "Saint-Étienne", "London,GB", "L'Aquila", "Москва", "St. Louis"])
def test_valid_city_names(weather, city):
    assert weather.validate_city(city)


@pytest.mark.parametrize("http_code,status,code", [
    (404, 404, "city_not_found"), (429, 429, "rate_limited"),
    (401, 500, "config_error"), (503, 502, "upstream_error"),
])
def test_owm_errors(weather, monkeypatch, http_code, status, code):
    monkeypatch.setattr(weather.urllib.request, "urlopen", FakeOWM(error_code=http_code))
    r = weather.lambda_handler(_event("Nibylandia"), None)
    assert r["statusCode"] == status
    assert json.loads(r["body"])["error"] == code


def test_owm_unreachable(weather, monkeypatch):
    monkeypatch.setattr(weather.urllib.request, "urlopen", FakeOWM(url_error=True))
    r = weather.lambda_handler(_event("Kraków"), None)
    assert r["statusCode"] == 504
    assert json.loads(r["body"])["error"] == "upstream_timeout"


def test_api_key_fetched_once(weather, owm, monkeypatch):
    calls = []
    orig = weather._get_api_key
    weather._api_key = None

    def spy():
        calls.append(weather._api_key)
        return orig()

    monkeypatch.setattr(weather, "_get_api_key", spy)
    weather.lambda_handler(_event("Poznań"), None)
    assert calls[0] is None and all(c == "test-key" for c in calls[1:])


def test_weather_by_coords(weather, owm):
    ev = {"routeKey": "GET /weather", "queryStringParameters": {"lat": "38.8951", "lon": "-77.0364"}}
    r = weather.lambda_handler(ev, None)
    assert r["statusCode"] == 200 and r["headers"]["X-Cache"] == "MISS"
    assert "lat=38.9" in owm.calls[0] and "lon=-77.04" in owm.calls[0]
    assert "lat=38.9" in owm.calls[1]                      # prognoza po tych samych wspolrzednych
    ev["queryStringParameters"] = {"lat": "38.90", "lon": "-77.04"}
    assert weather.lambda_handler(ev, None)["headers"]["X-Cache"] == "HIT"


@pytest.mark.parametrize("qs", [{"lat": "91", "lon": "0"}, {"lat": "abc", "lon": "1"}, {"lat": "50"}, {"lon": "nan"}])
def test_invalid_coords(weather, owm, qs):
    r = weather.lambda_handler({"routeKey": "GET /weather", "queryStringParameters": qs}, None)
    assert r["statusCode"] == 400 and json.loads(r["body"])["error"] == "invalid_coords"
    assert owm.calls == []


def test_cities(weather, owm):
    ev = {"routeKey": "GET /cities", "queryStringParameters": {"q": "Waszyng"}}
    r = weather.lambda_handler(ev, None)
    assert r["statusCode"] == 200
    cities = json.loads(r["body"])["cities"]
    assert [(c["name"], c["country"]) for c in cities] == [("Waszyngton", "US"), ("Washington", "GB")]
    assert cities[0] == {"name": "Waszyngton", "originalName": "Washington", "state": "District of Columbia",
                         "country": "US", "lat": 38.9, "lon": -77.04}
    assert "geo/1.0/direct" in owm.calls[0] and "limit=5" in owm.calls[0]
    assert weather.lambda_handler(ev, None)["headers"]["X-Cache"] == "HIT"
    assert len(owm.calls) == 1


@pytest.mark.parametrize("q", [None, "", "W"])
def test_cities_too_short(weather, owm, q):
    r = weather.lambda_handler({"routeKey": "GET /cities", "queryStringParameters": {"q": q} if q is not None else None}, None)
    assert (r["statusCode"], json.loads(r["body"])) == (200, {"cities": []})
    assert owm.calls == []


def test_cities_invalid(weather, owm):
    r = weather.lambda_handler({"routeKey": "GET /cities", "queryStringParameters": {"q": "<sc"}}, None)
    assert r["statusCode"] == 400
