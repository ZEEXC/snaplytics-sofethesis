from backend import demo_mode
from django.core.cache import cache
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from ._common import logger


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
