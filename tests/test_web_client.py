"""The built web client is served on the same origin as the API."""

import pytest
from fastapi.testclient import TestClient

from app.api.main import create_app
from app.config import Settings

INDEX = "<!doctype html><title>client</title>"
ASSET = "console.log('app')"


@pytest.fixture
def dist(tmp_path):
    root = tmp_path / "dist"
    (root / "assets").mkdir(parents=True)
    (root / "index.html").write_text(INDEX)
    (root / "assets" / "app.abc123.js").write_text(ASSET)
    (root / "favicon.svg").write_text("<svg/>")
    # A file next to the build that must never be reachable.
    (tmp_path / "secret.txt").write_text("outside")
    return root


def _client(tmp_path, dist) -> TestClient:
    settings = Settings(
        _env_file=None,
        db_path=tmp_path / "web.db",
        stand_now="2026-12-02T08:00:00+09:00",
        web_dist=dist,
    )
    return TestClient(create_app(settings))


def _assert_client_headers(r) -> None:
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["referrer-policy"] == "same-origin"


@pytest.mark.parametrize("path", ["/", "/drafts/abc", "/c/123", "/materials/x/y"])
def test_client_routes_answer_index_without_cache(tmp_path, dist, path):
    r = _client(tmp_path, dist).get(path)
    assert r.status_code == 200
    assert r.text == INDEX
    assert r.headers["content-type"].startswith("text/html")
    assert r.headers["cache-control"] == "no-cache"
    _assert_client_headers(r)


def test_hashed_asset_is_cached_for_long_with_its_own_type(tmp_path, dist):
    r = _client(tmp_path, dist).get("/assets/app.abc123.js")
    assert r.status_code == 200
    assert r.text == ASSET
    assert "javascript" in r.headers["content-type"]
    assert r.headers["cache-control"] == "public, max-age=31536000, immutable"
    _assert_client_headers(r)


def test_top_level_file_is_served_without_long_cache(tmp_path, dist):
    r = _client(tmp_path, dist).get("/favicon.svg")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("image/svg+xml")
    assert r.headers["cache-control"] == "no-cache"


def test_missing_asset_is_a_404_not_the_page(tmp_path, dist):
    r = _client(tmp_path, dist).get("/assets/gone.123.js")
    assert r.status_code == 404
    assert INDEX not in r.text


def test_unknown_api_path_keeps_the_api_json_404(tmp_path, dist):
    client = _client(tmp_path, dist)
    for path in ("/api/nope", "/api", "/api/nope/deeper"):
        r = client.get(path)
        assert r.status_code == 404, path
        assert r.json()["error"]["code"] == "not_found"


def test_wrong_method_on_api_route_is_still_405(tmp_path, dist):
    r = _client(tmp_path, dist).delete("/api/health")
    assert r.status_code == 405
    assert r.json()["error"]["code"] == "method_not_allowed"


@pytest.mark.parametrize(
    "path",
    [
        "/..%2f..%2fetc/passwd",
        "/..%2fsecret.txt",
        "/assets/../../app/config.py",
        "/assets/..%2f..%2fsecret.txt",
        "/%2e%2e/secret.txt",
    ],
)
def test_traversal_never_leaves_the_build(tmp_path, dist, path):
    r = _client(tmp_path, dist).get(path)
    assert r.status_code in (200, 404)
    assert "outside" not in r.text
    assert "root:" not in r.text
    assert "class Settings" not in r.text
    if r.status_code == 200:
        assert r.text == INDEX


def test_head_on_root_works(tmp_path, dist):
    r = _client(tmp_path, dist).head("/")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/html")
    assert r.content == b""


def test_post_to_a_client_route_is_not_answered_with_the_page(tmp_path, dist):
    r = _client(tmp_path, dist).post("/drafts/abc", json={})
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


def test_without_a_build_root_says_so_and_api_works(tmp_path):
    client = _client(tmp_path, tmp_path / "missing")
    r = client.get("/")
    assert r.status_code == 200
    body = r.json()
    assert body["api"] == "/api"
    assert "web" in body["detail"].lower() or "клиент" in body["detail"].lower()
    _assert_client_headers(r)
    assert client.get("/api/health").json()["status"] == "ok"
    assert client.get("/drafts/abc").status_code == 404


@pytest.mark.parametrize(
    "path",
    ["/" + "a" * 300, "/" + "/".join(["a"] * 3000), "/assets/" + "b" * 300],
)
def test_overlong_paths_are_a_404_not_a_500(tmp_path, dist, path):
    r = _client(tmp_path, dist).get(path)
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"
    _assert_client_headers(r)


@pytest.mark.parametrize(
    "request_args",
    [("GET", "/assets/gone.123.js"), ("GET", "/..%2fsecret.txt"), ("POST", "/drafts/abc")],
)
def test_the_module_404s_carry_the_security_headers(tmp_path, dist, request_args):
    method, path = request_args
    r = _client(tmp_path, dist).request(method, path)
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"
    _assert_client_headers(r)


def test_head_on_root_without_a_build_answers_like_get(tmp_path):
    client = _client(tmp_path, tmp_path / "missing")
    get, head = client.get("/"), client.head("/")
    assert head.status_code == get.status_code == 200
    assert head.headers["content-type"] == get.headers["content-type"]
    _assert_client_headers(head)


def test_a_long_middle_segment_is_a_404_like_a_long_name(tmp_path, dist):
    client = _client(tmp_path, dist)
    for path in ("/a/" + "b" * 300 + "/c", "/" + "b" * 300):
        r = client.get(path)
        assert r.status_code == 404, path
        assert r.json()["error"]["code"] == "not_found"


@pytest.mark.parametrize(("method", "path"), [("GET", "/api/nope"), ("POST", "/api/nope/x")])
def test_api_answers_are_exactly_the_api_own(tmp_path, dist, method, path):
    with_client = _client(tmp_path, dist).request(method, path)
    (tmp_path / "bare").mkdir()
    bare = _client(tmp_path / "bare", tmp_path / "missing").request(method, path)
    assert with_client.status_code == bare.status_code == 404
    assert with_client.json() == bare.json()
    drop = {"x-request-id", "content-length"}
    assert {k: v for k, v in with_client.headers.items() if k not in drop} == {
        k: v for k, v in bare.headers.items() if k not in drop
    }
    assert "x-content-type-options" not in with_client.headers
