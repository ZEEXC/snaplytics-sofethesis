from urllib.parse import urlsplit

from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from django.utils import timezone
from backend.models import KioskSettings
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from ._common import _is_dev_mode_user, _write_action_log


DEFAULT_KIOSK_URL = "https://thesis.pinoyflex.tv/kiosk/"


def _validate_kiosk_url(value):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > 2048:
        return None

    value = value.strip()
    try:
        parsed = urlsplit(value)
        URLValidator(schemes=["https"])(value)
    except (ValidationError, ValueError):
        return None

    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        return None
    return value


@api_view(["GET", "PATCH"])
@permission_classes([AllowAny])
def kiosk_settings(request):
    """Public kiosk URL read; only dev-mode staff may change the URL."""
    if request.method == "PATCH" and not _is_dev_mode_user(
        getattr(request, "user", None)
    ):
        return Response(
            {"detail": "Only dev-mode staff can change the kiosk URL."},
            status=status.HTTP_403_FORBIDDEN,
        )

    settings, _ = KioskSettings.objects.get_or_create(
        pk=1,
        defaults={"url": DEFAULT_KIOSK_URL},
    )

    if request.method == "GET":
        return Response({"url": settings.url, "updated_at": settings.updated_at})

    url = _validate_kiosk_url(request.data.get("url"))
    if url is None:
        return Response(
            {"detail": "Enter a valid HTTPS URL without embedded credentials."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    previous_url = settings.url
    if url != previous_url:
        settings.url = url
        settings.updated_at = timezone.now()
        settings.save(update_fields=["url", "updated_at"])
        _write_action_log(
            request,
            "kiosk_url_updated",
            "Updated the kiosk browser URL",
            metadata={
                "previous_host": urlsplit(previous_url).hostname,
                "host": urlsplit(url).hostname,
            },
        )

    return Response({"url": settings.url, "updated_at": settings.updated_at})
