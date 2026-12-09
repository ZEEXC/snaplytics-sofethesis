"""Demo mode: a throwaway session on the real database.

Turning it on saves a copy of the studio tables (customers, bookings, coupons, points,
logs...). Turning it off puts that copy back, so everything saved during the demo
(kiosk bookings, new customers, coupon uses, edits) is gone. Emails are not sent while
it is on. Any signed-in staff account can switch it. Staff accounts (auth users, StaffProfile, password resets) are not touched.

The snapshot file is also the on/off flag, so every Django process sees the same state
and a server restart keeps demo mode on until someone turns it off.
"""

import threading
from pathlib import Path

from django.apps import apps
from django.conf import settings
from django.core import serializers
from django.core.mail import get_connection
from django.core.mail.backends.base import BaseEmailBackend
from django.core.management import call_command
from django.core.management.color import no_style
from django.db import connection, transaction

# Holds customer names and emails: kept out of git by .gitignore (db_backups/demo_snapshot.*).
SNAPSHOT = Path(settings.BASE_DIR).parent / "db_backups" / "demo_snapshot.json"
SKIP = {"StaffProfile", "PasswordResetRequest"}
_lock = threading.Lock()


def _models():
    return [m for m in apps.get_app_config("backend").get_models() if m.__name__ not in SKIP]


def is_on():
    return SNAPSHOT.exists()


def start():
    with _lock:
        if is_on():
            return
        SNAPSHOT.parent.mkdir(parents=True, exist_ok=True)
        tmp = SNAPSHOT.with_suffix(".tmp")
        labels = [m._meta.label for m in _models()]
        # Own UTF-8 file: dumpdata's output= uses the Windows locale codec (cp1252) and fails on e.g. "‑".
        with open(tmp, "w", encoding="utf-8") as f:
            call_command("dumpdata", *labels, stdout=f, verbosity=0)
        tmp.replace(SNAPSHOT)  # appears only once complete, so a half-written copy never counts as on


def stop():
    with _lock:
        if not is_on():
            return
        models = _models()
        # One transaction: if anything fails, the demo data stays and demo mode stays on.
        with transaction.atomic():
            with connection.cursor() as cur:
                # Plain DELETE, no cascade: FKs are checked at commit, so a table outside this
                # set still pointing at a deleted row makes the whole restore roll back.
                for m in models:
                    cur.execute(f"DELETE FROM {connection.ops.quote_name(m._meta.db_table)}")
            # Batched inserts, not loaddata's one INSERT per row: ~12k rows to a remote
            # database took minutes and timed out the request. No model has auto_now, so
            # bulk_create keeps every saved value as is.
            rows = {}
            with open(SNAPSHOT, encoding="utf-8") as f:
                for item in serializers.deserialize("json", f):
                    rows.setdefault(type(item.object), []).append(item.object)
            for model, objs in rows.items():
                model._base_manager.bulk_create(objs, batch_size=500)
            with connection.cursor() as cur:
                for sql in connection.ops.sequence_reset_sql(no_style(), models):
                    cur.execute(sql)
        SNAPSHOT.unlink()


class DemoSafeEmailBackend(BaseEmailBackend):
    """Wraps the real backend (settings.DEMO_REAL_EMAIL_BACKEND); drops mail while demo mode is on."""

    def __init__(self, fail_silently=False, **kwargs):
        super().__init__(fail_silently=fail_silently)
        self._real = get_connection(settings.DEMO_REAL_EMAIL_BACKEND, fail_silently=fail_silently, **kwargs)

    def open(self):
        return None if is_on() else self._real.open()

    def close(self):
        return self._real.close()

    def send_messages(self, email_messages):
        if is_on():
            return len(list(email_messages))  # report as sent so booking/coupon flows carry on
        return self._real.send_messages(email_messages)
