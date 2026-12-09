from django.contrib.auth import get_user_model
from django.db.models.signals import post_save
from django.dispatch import receiver

from .models import StaffProfile

User = get_user_model()


@receiver(post_save, sender=User)
def ensure_staff_profile(sender, instance, created, using=None, **kwargs):
    # Same database as the user: the Dev demo switch saves users into the demo database.
    StaffProfile.objects.using(using).get_or_create(user=instance)
