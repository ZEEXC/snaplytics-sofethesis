"""Reuse GET /api/ responses until the data changes.

Every successful write request (POST/PUT/PATCH/DELETE) through Django bumps a
version number, so the next GET recomputes. Until then, a repeat GET from the
same login gets the stored response without touching the database. Writes made
outside Django (scripts, direct DB edits) are picked up after MAX_AGE seconds.

POST /api/cache/bust/ bumps the version on demand (the shell's Refresh button).
GET /api/cache/version/ returns the current version so clients can reuse their own copies.
"""

import hashlib
import time

from django.core.cache import cache
from django.http import HttpResponse, JsonResponse
from django.utils.cache import patch_vary_headers

# Bounds staleness for writes Django never sees.
MAX_AGE = 120
# Not cached: login state, AI answers the user asks to regenerate, cron jobs with side effects,
# demo on/off (every window polls it; must never be stale).
SKIP_PREFIXES = ("/api/auth/", "/api/ai/", "/api/cron/", "/api/kiosk/", "/api/demo-mode/", "/api/demo-db/")
BUST_PATH = "/api/cache/bust/"
VERSION_PATH = "/api/cache/version/"

# shortcut: version lives in this process (runserver is one process); with several
# workers, move it to a shared cache (e.g. Redis) so all workers see each bump.
# Time-based so a restarted server never hands out a version clients already hold.
_version = time.time_ns()


def bump():
    global _version
    _version = max(time.time_ns(), _version + 1)


def _key(request):
    auth = request.META.get("HTTP_AUTHORIZATION", "")
    who = hashlib.sha256(auth.encode()).hexdigest()[:16]
    path = hashlib.sha256(request.get_full_path().encode()).hexdigest()
    return f"apicache:{_version}:{who}:{path}"


class ApiResponseCacheMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        path = request.path
        if not path.startswith("/api/"):
            return self.get_response(request)

        if request.method == "GET" and path == VERSION_PATH:
            # Opaque string: hides write times on the public tunnel, and JS can't round it.
            token = hashlib.sha256(str(_version).encode()).hexdigest()[:16]
            return JsonResponse({"v": token}, headers={"Cache-Control": "no-store"})

        if request.method == "POST" and path == BUST_PATH:
            bump()
            return HttpResponse(status=204)

        if request.method not in ("GET", "HEAD"):
            response = self.get_response(request)
            if response.status_code < 400:
                bump()
            return response

        if path.startswith(SKIP_PREFIXES):
            return self.get_response(request)

        key = _key(request)
        hit = cache.get(key)
        if hit is not None and time.time() - hit["at"] < MAX_AGE:
            response = HttpResponse(hit["body"], status=200, content_type=hit["type"])
        else:
            version_before = _version
            response = self.get_response(request)
            # Only store when no write landed mid-request, so stale data is never kept.
            if (
                response.status_code == 200
                and not getattr(response, "streaming", False)
                and version_before == _version
            ):
                cache.set(
                    key,
                    {"body": response.content, "type": response.get("Content-Type", ""), "at": time.time()},
                    MAX_AGE,
                )
        # Browser keeps a private copy but must ask first; unchanged data comes back as a tiny 304.
        response["Cache-Control"] = "private, no-cache"
        patch_vary_headers(response, ("Authorization",))
        return response
