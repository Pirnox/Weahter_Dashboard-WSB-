import json
import uuid

import pytest

CID = str(uuid.uuid4())


def _ev(route, body=None, fid=None, cid=CID):
    ev = {"routeKey": route, "headers": {"x-client-id": cid} if cid else {}}
    if body is not None:
        ev["body"] = body if isinstance(body, str) else json.dumps(body)
    if fid is not None:
        ev["pathParameters"] = {"id": fid}
    return ev


def _call(fav, *a, **kw):
    r = fav.lambda_handler(_ev(*a, **kw), None)
    return r["statusCode"], (json.loads(r["body"]) if r.get("body") else None)


def test_add_list_remove(favorites):
    assert _call(favorites, "GET /favorites") == (200, {"favorites": []})
    s, b = _call(favorites, "POST /favorites", {"city": "Kraków"})
    assert (s, b["created"]) == (201, True)
    s, b = _call(favorites, "POST /favorites", {"city": "  kraków "})
    assert (s, b["created"]) == (200, False)  # duplikat (case-insensitive)
    _call(favorites, "POST /favorites", {"city": "Zielona Góra"})

    s, b = _call(favorites, "GET /favorites")
    assert [f["city"] for f in b["favorites"]] == ["Kraków", "Zielona Góra"]

    ids = {f["city"]: f["id"] for f in b["favorites"]}
    s, b = _call(favorites, "DELETE /favorites/{id}", fid=ids["Zielona Góra"])
    assert (s, b) == (204, None)
    s, b = _call(favorites, "GET /favorites")
    assert [f["city"] for f in b["favorites"]] == ["Kraków"]


def test_clients_are_isolated(favorites):
    _call(favorites, "POST /favorites", {"city": "Kraków"})
    s, b = _call(favorites, "GET /favorites", cid=str(uuid.uuid4()))
    assert b == {"favorites": []}


@pytest.mark.parametrize("cid", [None, "", "abc", "1; DROP TABLE"])
def test_client_id_required(favorites, cid):
    s, b = _call(favorites, "GET /favorites", cid=cid)
    assert (s, b["error"]) == (400, "invalid_client_id")


@pytest.mark.parametrize("body,code", [
    ("not json", "invalid_json"), ("[1]", "invalid_json"), ({}, "missing_city"),
    ({"city": 5}, "missing_city"), ({"city": "<b>"}, "invalid_city"),
])
def test_post_validation(favorites, body, code):
    s, b = _call(favorites, "POST /favorites", body)
    assert (s, b["error"]) == (400, code)


def test_body_too_large(favorites):
    s, b = _call(favorites, "POST /favorites", {"city": "a" * 2000})
    assert (s, b["error"]) == (413, "body_too_large")


def test_limit(favorites):
    letters = "abcdefghijklmnopqrstuvwxyz"
    for i in range(favorites.MAX_FAVORITES):
        assert _call(favorites, "POST /favorites", {"city": "Miasto " + letters[i]})[0] == 201
    s, b = _call(favorites, "POST /favorites", {"city": "Jeszcze jedno"})
    assert (s, b["error"]) == (409, "too_many_favorites")


def test_unknown_route(favorites):
    s, b = _call(favorites, "PUT /favorites")
    assert (s, b["error"]) == (404, "not_found")


def test_non_utf8_base64_body(favorites):
    import base64
    ev = _ev("POST /favorites")
    ev["body"] = base64.b64encode('{"city":"Gdańsk"}'.encode("cp1250")).decode()
    ev["isBase64Encoded"] = True
    r = favorites.lambda_handler(ev, None)
    assert r["statusCode"] == 400
    assert json.loads(r["body"])["error"] == "invalid_json"


def test_utf8_base64_body(favorites):
    import base64
    ev = _ev("POST /favorites")
    ev["body"] = base64.b64encode('{"city":"Gdańsk"}'.encode()).decode()
    ev["isBase64Encoded"] = True
    assert favorites.lambda_handler(ev, None)["statusCode"] == 201


def test_favorite_with_coords(favorites):
    s, b = _call(favorites, "POST /favorites", {"city": "Waszyngton, Dystrykt Kolumbii, US", "lat": 38.8951, "lon": -77.0364})
    assert (s, b["id"]) == (201, "@38.90,-77.04")
    # to samo miejsce, inna etykieta -> duplikat
    s, b = _call(favorites, "POST /favorites", {"city": "Washington, US", "lat": 38.9, "lon": -77.04})
    assert (s, b["created"]) == (200, False)
    # inny Waszyngton (inne wspolrzedne) -> osobny wpis
    assert _call(favorites, "POST /favorites", {"city": "Waszyngton, Waszyngton, US", "lat": 47.27, "lon": -120.84})[0] == 201
    s, b = _call(favorites, "GET /favorites")
    assert b["favorites"][0] == {"id": "@38.90,-77.04", "city": "Waszyngton, Dystrykt Kolumbii, US",
                                 "addedAt": b["favorites"][0]["addedAt"], "lat": 38.9, "lon": -77.04}
    assert _call(favorites, "DELETE /favorites/{id}", fid="%4038.90%2C-77.04")[0] == 204
    assert len(_call(favorites, "GET /favorites")[1]["favorites"]) == 1


@pytest.mark.parametrize("body,code", [
    ({"city": "X", "lat": 91, "lon": 0}, "invalid_coords"),
    ({"city": "X", "lat": "52", "lon": 21}, "invalid_coords"),
    ({"city": "X", "lat": True, "lon": 21}, "invalid_coords"),
    ({"city": "X", "lat": 52}, "invalid_coords"),
    ({"city": "<script>", "lat": 52, "lon": 21}, "invalid_city"),
])
def test_coords_validation(favorites, body, code):
    s, b = _call(favorites, "POST /favorites", body)
    assert (s, b["error"]) == (400, code)


def test_delete_invalid_id(favorites):
    s, b = _call(favorites, "DELETE /favorites/{id}", fid="a/b")
    assert (s, b["error"]) == (400, "invalid_id")
