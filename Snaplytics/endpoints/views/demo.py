import os
import subprocess
import sys
from pathlib import Path

from backend import demo_mode
from django.conf import settings
from django.core.cache import cache
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from ._common import _is_dev_mode_user, logger


@api_view(["GET", "POST"])
def demo_mode_view(request):
    """
    GET  /api/demo-mode/            -> {"on": bool}
    POST /api/demo-mode/ {"on": b}  -> {"on": bool}; any signed-in staff account (the API default
    IsAuthenticated keeps the anonymous kiosk out).
    Off restores the data saved when it was turned on (see backend/demo_mode.py).
    """
    if request.method == "POST":
        try:
            if request.data.get("on"):
                demo_mode.start()
            else:
                demo_mode.stop()
                cache.clear()  # cached catalog/analytics may describe demo data
        except Exception:
            logger.exception("demo mode switch failed")
            return Response(
                {"detail": "Could not switch demo mode. Nothing was changed.", "on": demo_mode.is_on()},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
    return Response({"on": demo_mode.is_on()})


@api_view(["GET", "POST"])
def demo_db_view(request):
    """
    GET  /api/demo-db/            -> {"on", "allowed"}: is the server on the dummy demo database?
    POST /api/demo-db/ {"on": b}  -> Dev accounts only. Writes or removes the flag file, then
    touches settings.py so runserver reloads onto the other database (a few seconds). Turning it
    on seeds the demo database the first time and copies the caller's login into it, so the same
    session can switch back.
    """
    allowed = _is_dev_mode_user(request.user)
    if request.method == "GET":
        return Response({"on": settings.DEMO_DB, "allowed": allowed})
    if not allowed:
        return Response({"detail": "Only Dev accounts can switch the demo database."}, status=status.HTTP_403_FORBIDDEN)
    want = bool(request.data.get("on"))
    if want == settings.DEMO_DB:
        return Response({"on": want, "restarting": False})
    if not want and settings.DEMO_DB_ENV:
        return Response(
            {"detail": "HEIGEN_DEMO_DB=1 is set in .env: remove it and restart Django to leave the demo database."},
            status=status.HTTP_409_CONFLICT,
        )
    try:
        if want:
            if not settings.DEMO_DB_FILE.exists():
                _seed_demo_db()
            _copy_login_to_demo(request)
            settings.DEMO_DB_FLAG.write_text("1", encoding="utf-8")
        else:
            settings.DEMO_DB_FLAG.unlink(missing_ok=True)
    except Exception as e:
        logger.exception("demo database switch failed")
        return Response({"detail": f"Could not switch the demo database: {e}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
    # runserver reloads when a watched file changes; settings.py reads the flag on start.
    os.utime(sys.modules[os.environ["DJANGO_SETTINGS_MODULE"]].__file__)
    return Response({"on": want, "restarting": True})


def _seed_demo_db():
    env = {**os.environ, "HEIGEN_DEMO_DB": "1"}
    result = subprocess.run(
        [sys.executable, str(Path(settings.BASE_DIR) / "manage.py"), "seed_demo_db"],
        env=env, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300,
    )
    if result.returncode != 0:
        raise RuntimeError((result.stderr or result.stdout).strip().splitlines()[-1])


def _copy_login_to_demo(request):
    """Same username, password, Dev profile and token in the demo database (by username: ids differ)."""
    from django.contrib.auth import get_user_model
    from rest_framework.authtoken.models import Token

    from backend.models import StaffProfile

    real = request.user
    profile = StaffProfile.objects.filter(user=real).first()
    user, _ = get_user_model().objects.using("demo").update_or_create(
        username=real.username,
        defaults={
            "password": real.password, "email": real.email, "first_name": real.first_name,
            "last_name": real.last_name, "is_staff": real.is_staff, "is_superuser": real.is_superuser,
            "is_active": True,
        },
    )
    StaffProfile.objects.using("demo").update_or_create(user=user, defaults={
        "dev_mode": True, "must_change_password": False, "profile_completed": True,
        "nickname": profile.nickname if profile else None,
        "profile_photo_url": profile.profile_photo_url if profile else None,
    })
    if isinstance(request.auth, Token):
        Token.objects.using("demo").filter(user=user).exclude(key=request.auth.key).delete()
        Token.objects.using("demo").update_or_create(key=request.auth.key, defaults={"user": user})
