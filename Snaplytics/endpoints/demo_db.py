"""Switch between the real and the demo database while the server runs.

settings.py picks the database once, when it is first imported. gunicorn can import it
in the master process, so restarting workers does not re-read the flag file (seen on
Render). Instead, every request compares the flag with the database in use and, when
they differ, points Django's connections at the other one: no restart, any server.
"""

import threading

from django.conf import settings
from django.db import connections

from . import api_cache

_lock = threading.Lock()
# Bumped on every switch; each thread drops its old connection objects when it sees a new one.
_generation = 0
_seen = threading.local()


def wanted():
    """True when the server should be on the demo database (env var or flag file)."""
    return settings.DEMO_DB_ENV or settings.DEMO_DB_FLAG.exists()


def _databases(demo_on):
    current = settings.DATABASES
    real = current["real"] if settings.DEMO_DB else current["default"]
    demo = current["default"] if settings.DEMO_DB else current["demo"]
    return {"default": demo, "real": real} if demo_on else {"default": real, "demo": demo}


def sync():
    """Use the database the flag asks for. Returns True if this call switched it."""
    global _generation
    switched = False
    want = wanted()
    if want != settings.DEMO_DB:
        with _lock:
            if want != settings.DEMO_DB:
                connections.close_all()
                settings.DATABASES = _databases(want)
                settings.DEMO_DB = want
                # The handler caches its settings dict; give it the new one.
                connections.__dict__["settings"] = connections.configure_settings(settings.DATABASES)
                _generation += 1
                api_cache.bump()  # cached responses describe the other database
                switched = True
    if getattr(_seen, "generation", 0) != _generation:
        # Connection objects are per thread and keep the settings they were made with.
        for alias in ("default", "real", "demo"):
            conn = getattr(connections._connections, alias, None)
            if conn is not None:
                conn.close()
                delattr(connections._connections, alias)
        _seen.generation = _generation
    return switched


class DemoDbSwitchMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        sync()
        return self.get_response(request)
