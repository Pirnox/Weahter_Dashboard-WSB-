"""Lambda `favorites` - ulubione miasta anonimowego klienta (README D2).

Trasy (HTTP API, payload 2.0):
  GET    /favorites          -> lista miast klienta
  POST   /favorites          -> body {"city": "Waszyngton, US", "lat": 38.9, "lon": -77.04}
                                (lat/lon opcjonalne, ale zalecane - jednoznaczne miejsce)
  DELETE /favorites/{id}     -> usuwa miasto (id z listy)

Klient identyfikowany naglowkiem X-Client-Id (UUID generowany i trzymany w localStorage).
"""
from __future__ import annotations

import base64
import json
import logging
import os
import re
import time
import unicodedata
import urllib.parse
import uuid
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

logger = logging.getLogger()
logger.setLevel(os.environ.get("LOG_LEVEL", "INFO"))

MAX_FAVORITES = 20
MAX_BODY_BYTES = 1024
# Te same reguly co w Lambdzie weather (celowa duplikacja - funkcje sa niezalezne).
CITY_RE = re.compile(r"^[^\W\d_](?:[^\W\d_]|[\s\-'.])*(?:,\s*[A-Za-z]{2})?$")
CITY_MAX_LEN = 85

_dynamodb_table = None


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def _response(status: int, body: dict | None = None) -> dict:
    resp = {"statusCode": status, "headers": {"Cache-Control": "no-store"}}
    if body is not None:
        resp["headers"]["Content-Type"] = "application/json; charset=utf-8"
        resp["body"] = json.dumps(body, ensure_ascii=False)
    return resp


def _log(level: int, msg: str, **fields) -> None:
    logger.log(level, json.dumps({"msg": msg, **fields}, ensure_ascii=False, default=str))


def _table():
    global _dynamodb_table
    if _dynamodb_table is None:
        _dynamodb_table = boto3.resource("dynamodb").Table(os.environ["FAVORITES_TABLE"])
    return _dynamodb_table


def validate_city(raw) -> str:
    if not isinstance(raw, str) or not raw.strip():
        raise ApiError(400, "missing_city", "Podaj nazwę miasta.")
    city = " ".join(unicodedata.normalize("NFC", raw).split())
    if len(city) > CITY_MAX_LEN or not CITY_RE.match(city):
        raise ApiError(400, "invalid_city", "Nazwa miasta zawiera niedozwolone znaki.")
    return city


LABEL_RE = re.compile(r"^[^\W\d_][^<>\"\\{}]*$")  # etykieta z podpowiedzi: "Waszyngton, Dystrykt Kolumbii, US"
LABEL_MAX_LEN = 120
ID_RE = re.compile(r"^(@-?\d{1,2}\.\d{2},-?\d{1,3}\.\d{2}|[^/]{1,85})$")


def city_key(city: str) -> str:
    return city.casefold().replace(", ", ",")


def validate_label(raw) -> str:
    if not isinstance(raw, str) or not raw.strip():
        raise ApiError(400, "missing_city", "Podaj nazwę miasta.")
    label = " ".join(unicodedata.normalize("NFC", raw).split())
    if len(label) > LABEL_MAX_LEN or not LABEL_RE.match(label):
        raise ApiError(400, "invalid_city", "Nazwa miasta zawiera niedozwolone znaki.")
    return label


def parse_coords(lat, lon) -> tuple[float, float]:
    if isinstance(lat, bool) or isinstance(lon, bool) or not all(isinstance(v, (int, float)) for v in (lat, lon)):
        raise ApiError(400, "invalid_coords", "Niepoprawne współrzędne.")
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ApiError(400, "invalid_coords", "Niepoprawne współrzędne.")
    return round(float(lat), 2), round(float(lon), 2)


def favorite_id(city: str, coords: tuple[float, float] | None) -> str:
    return f"@{coords[0]:.2f},{coords[1]:.2f}" if coords else city_key(city)


def get_client_id(event: dict) -> str:
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    raw = headers.get("x-client-id", "")
    try:
        return str(uuid.UUID(raw))
    except (ValueError, AttributeError, TypeError):
        raise ApiError(400, "invalid_client_id", "Brak lub niepoprawny identyfikator klienta (X-Client-Id).") from None


def _parse_body(event: dict) -> dict:
    body = event.get("body") or ""
    if event.get("isBase64Encoded"):
        try:
            body = base64.b64decode(body).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "invalid_json", "Niepoprawne kodowanie danych (oczekiwano UTF-8).") from None
    if len(body.encode("utf-8")) > MAX_BODY_BYTES:
        raise ApiError(413, "body_too_large", "Zbyt duże żądanie.")
    try:
        data = json.loads(body)
    except (json.JSONDecodeError, TypeError):
        raise ApiError(400, "invalid_json", "Niepoprawny format danych (oczekiwano JSON).") from None
    if not isinstance(data, dict):
        raise ApiError(400, "invalid_json", "Niepoprawny format danych (oczekiwano obiektu JSON).")
    return data


# --------------------------------------------------------------------------- operacje

def list_favorites(client_id: str) -> list[dict]:
    resp = _table().query(KeyConditionExpression=Key("clientId").eq(client_id))
    items = sorted(resp.get("Items", []), key=lambda i: int(i.get("addedAt", 0)))
    out = []
    for i in items:
        fav = {"id": i["city"], "city": i["displayName"], "addedAt": int(i["addedAt"])}
        if "lat" in i:
            fav.update(lat=float(i["lat"]), lon=float(i["lon"]))
        out.append(fav)
    return out


def add_favorite(client_id: str, city: str, coords: tuple[float, float] | None) -> tuple[int, dict]:
    fid = favorite_id(city, coords)
    existing = list_favorites(client_id)
    if any(f["id"] == fid for f in existing):
        return 200, {"id": fid, "city": city, "created": False}
    if len(existing) >= MAX_FAVORITES:
        raise ApiError(409, "too_many_favorites", f"Możesz mieć maksymalnie {MAX_FAVORITES} ulubionych miast.")
    item = {"clientId": client_id, "city": fid, "displayName": city, "addedAt": int(time.time())}
    if coords:
        # DynamoDB nie przyjmuje float - Decimal przez str (bez artefaktow binarnych)
        item.update(lat=Decimal(f"{coords[0]:.2f}"), lon=Decimal(f"{coords[1]:.2f}"))
    _table().put_item(Item=item)
    return 201, {"id": fid, "city": city, "created": True}


def remove_favorite(client_id: str, fid: str) -> None:
    _table().delete_item(Key={"clientId": client_id, "city": fid})


# --------------------------------------------------------------------------- handler

def lambda_handler(event, context):
    route = event.get("routeKey", "")
    try:
        client_id = get_client_id(event)

        if route == "GET /favorites":
            return _response(200, {"favorites": list_favorites(client_id)})

        if route == "POST /favorites":
            data = _parse_body(event)
            has_coords = data.get("lat") is not None or data.get("lon") is not None
            if has_coords:
                coords = parse_coords(data.get("lat"), data.get("lon"))
                city = validate_label(data.get("city"))
            else:
                coords, city = None, validate_city(data.get("city"))
            status, body = add_favorite(client_id, city, coords)
            _log(logging.INFO, "favorite_added", created=body["created"])
            return _response(status, body)

        if route == "DELETE /favorites/{id}":
            raw = (event.get("pathParameters") or {}).get("id") or ""
            fid = urllib.parse.unquote(raw)
            if not ID_RE.match(fid):
                raise ApiError(400, "invalid_id", "Niepoprawny identyfikator ulubionego miasta.")
            remove_favorite(client_id, fid)
            _log(logging.INFO, "favorite_removed")
            return _response(204)

        raise ApiError(404, "not_found", "Nieznana operacja.")
    except ApiError as err:
        _log(logging.INFO, "favorites_error", route=route, code=err.code, status=err.status)
        return _response(err.status, {"error": err.code, "message": err.message})
    except Exception:
        logger.exception("favorites_unhandled")
        return _response(500, {"error": "internal_error", "message": "Wystąpił nieoczekiwany błąd. Spróbuj ponownie."})
