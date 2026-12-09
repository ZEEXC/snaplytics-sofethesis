"""Fill the dummy demo database (HEIGEN_DEMO_DB=1) with fake customers and a demo login.

Copies the real catalog (categories, packages, add-ons, coupons, loyalty settings) read-only
from the real database, then makes 100 fake customers with 1-5 bookings each (about 2 on average). Points are credited
through the same code the app uses, so balances, claims and coupons behave like normal.
"""

import random
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from backend.loyalty_utils import effective_package_price, maybe_credit_booking
from backend.renewal_utils import recompute_customer_renewal_profile
from backend.models import (
    ActionLog,
    Addon,
    Booking,
    BookingAddon,
    Category,
    Coupon,
    CouponSent,
    CouponUsage,
    Customer,
    LoyaltySettings,
    Package,
    Renewal,
)

FIRST = [
    "Andrea", "Bea", "Carlo", "Dana", "Enzo", "Faith", "Gabe", "Hannah", "Ivan", "Jasmine",
    "Kyle", "Lia", "Miguel", "Nina", "Owen", "Pia", "Rafael", "Sofia", "Tristan", "Ysa",
    "Aaron", "Bianca", "Cedric", "Denise", "Elijah", "Francine", "Gian", "Isabel", "Joaquin", "Kat",
]
LAST = [
    "Santos", "Reyes", "Cruz", "Bautista", "Garcia", "Mendoza", "Torres", "Flores", "Ramos",
    "Villanueva", "Aquino", "Castillo", "Navarro", "Domingo", "Salazar", "Lim", "Tan", "Dela Cruz",
]
SOURCES = ["Walk-in", "Facebook", "Instagram", "TikTok", "Referral"]
BOOKINGS_PER_CUSTOMER = [1, 2, 3, 4, 5]
BOOKING_WEIGHTS = [45, 27, 15, 8, 5]  # mean about 2.0
CATALOG = [Category, Package, Addon, Coupon, LoyaltySettings]
FAKE = [ActionLog, CouponUsage, CouponSent, BookingAddon, Booking, Renewal, Customer]


class Command(BaseCommand):
    help = "Fill the dummy demo database (HEIGEN_DEMO_DB=1) with fake data and a demo login."

    def add_arguments(self, parser):
        parser.add_argument("--customers", type=int, default=100)
        parser.add_argument("--username", default="demo")
        parser.add_argument("--password", default="demo1234")
        parser.add_argument("--reset", action="store_true", help="Delete the current dummy data first.")

    def handle(self, *args, **o):
        # Never write fake rows into the real database.
        if not getattr(settings, "DEMO_DB", False) or "sqlite" not in settings.DATABASES["default"]["ENGINE"]:
            raise CommandError("Set HEIGEN_DEMO_DB=1 in .env first: this only runs on the dummy demo database.")
        settings.DATABASES["default"]["NAME"].parent.mkdir(parents=True, exist_ok=True)
        call_command("migrate", verbosity=0)

        if Customer.objects.exists() and not o["reset"]:
            raise CommandError("The demo database already has data. Add --reset to rebuild it.")
        with transaction.atomic():
            for model in FAKE + CATALOG[::-1]:
                model.objects.all().delete()
        self._copy_catalog()
        rng = random.Random(42)
        with transaction.atomic():
            self._coupons()
            customers = self._customers(rng, o["customers"])
            bookings = self._bookings(rng, customers)
        for b in bookings:
            maybe_credit_booking(b.pk)  # same crediting as a real booking
        for c in customers:
            recompute_customer_renewal_profile(c)  # renewal stats, as saving a booking does
        self._account(o["username"], o["password"])
        self.stdout.write(self.style.SUCCESS(
            f"Demo database ready: {len(customers)} customers, {len(bookings)} bookings, "
            f"{Package.objects.count()} packages. Login: {o['username']} / {o['password']} (OWNER)."
        ))

    def _copy_catalog(self):
        if "real" not in settings.DATABASES:
            raise CommandError("The real database is not configured (.env DB_*); the catalog is copied from it.")
        try:
            for model in CATALOG:
                rows = list(model.objects.using("real").filter(**(
                    {"deleted_at__isnull": True} if hasattr(model, "deleted_at") else {}
                )))
                model.objects.bulk_create(rows)  # keeps ids, so the trained recommender still matches
        except CommandError:
            raise
        except Exception as e:
            raise CommandError(f"Could not read the catalog from the real database: {e}") from e
        if not Package.objects.exists():
            raise CommandError("The real database has no packages to copy.")

    def _coupons(self):
        now = timezone.now()
        for code, kind, value in [("DEMO10", "percent", 10), ("WELCOME50", "fixed", 50)]:
            Coupon.objects.get_or_create(code=code, defaults={
                "discount_type": kind, "discount_value": value, "use_limit": None,
                "per_customer_limit": 1, "expires_at": now + timedelta(days=365),
            })

    def _customers(self, rng, n):
        now = timezone.now()
        out = []
        for i in range(n):
            first, last = rng.choice(FIRST), rng.choice(LAST)
            reg = now - timedelta(days=rng.randint(20, 540))
            out.append(Customer(
                full_name=f"{first} {last}",
                # example.com never receives mail, so no real person gets demo emails.
                email=f"{first}.{last}.{i + 1}".lower().replace(" ", "") + "@example.com",
                contact_number="09" + "".join(str(rng.randint(0, 9)) for _ in range(9)),
                instagram_handle=f"@{first.lower()}{i + 1}" if rng.random() < 0.4 else None,
                acquisition_source=rng.choice(SOURCES),
                consent="Agreed",
                registration_date=reg,
                created_at=reg,
                last_updated=reg,
            ))
        return Customer.objects.bulk_create(out)

    def _bookings(self, rng, customers):
        now = timezone.now()
        packages = list(Package.objects.filter(is_archived=False)) or list(Package.objects.all())
        addons = list(Addon.objects.all())
        coupons = list(Coupon.objects.all())
        # 1-5 bookings each, mostly one or two (about 2 on average), like a real studio.
        owners = [c for c in customers for _ in range(rng.choices(BOOKINGS_PER_CUSTOMER, weights=BOOKING_WEIGHTS)[0])]
        made = []
        for c in owners:
            start = max(c.registration_date, now - timedelta(days=540))
            # Every session is on or before today: the demo holds no bookings after the seed date.
            when = start + (now - start) * rng.random()
            when = timezone.localtime(when).replace(hour=rng.randint(9, 19), minute=rng.choice([0, 30]), second=0, microsecond=0)
            if when > now:  # today's random hour may still be ahead
                when -= timedelta(days=1)
            pkg = rng.choice(packages)
            price = float(effective_package_price(pkg))
            extra = rng.sample(addons, k=rng.choice([0, 0, 1, 2])) if addons else []
            lines = [(a, rng.randint(1, 2)) for a in extra]
            subtotal = price + sum(a.price * q for a, q in lines)
            coupon, cut = None, 0.0
            if coupons and rng.random() < 0.08:
                coupon = rng.choice(coupons)
                cut = subtotal * coupon.discount_value / 100 if coupon.discount_type == "percent" else coupon.discount_value
                if coupon.max_discount_amount:
                    cut = min(cut, coupon.max_discount_amount)
                cut = round(min(cut, subtotal), 2)
            paid = round(subtotal - cut, 2)
            gcash = paid if rng.random() < 0.5 else 0.0
            booked = min(when - timedelta(days=rng.randint(0, 14)), now)
            b = Booking.objects.create(
                customer=c, package=pkg, coupon=coupon, coupon_discount_amount=cut or None,
                session_date=when, total_price=paid, gcash_payment=gcash, cash_payment=paid - gcash,
                discounts=f"-{int(cut)}" if cut else "", session_status="BOOKED",
                created_at=booked, last_updated=booked,
            )
            for a, q in lines:
                BookingAddon.objects.create(
                    booking=b, addon=a, addon_quantity=q, addon_price=a.price,
                    total_addon_cost=a.price * q, created_at=booked, last_updated=booked,
                )
            if coupon:
                CouponSent.objects.get_or_create(coupon=coupon, customer=c, defaults={"sent_at": booked})
                CouponUsage.objects.create(coupon=coupon, customer=c, booking=b, discount_amount=cut, used_at=booked)
            made.append(b)
        # Coupons waiting in some inboxes, unused, so the kiosk can offer them.
        for c in rng.sample(customers, k=min(15, len(customers))):
            for coupon in coupons:
                if coupon.code in ("DEMO10", "WELCOME50"):
                    CouponSent.objects.get_or_create(coupon=coupon, customer=c)
        # Customer summary fields the app reads.
        for c in customers:
            mine = sorted((b for b in made if b.customer_id == c.pk), key=lambda b: b.session_date)
            c.package = mine[-1].package
            c.is_first_time = len(mine) == 1
            c.previous_session_counts = len(mine) - 1
        Customer.objects.bulk_update(customers, ["package", "is_first_time", "previous_session_counts"])
        return made

    def _account(self, username, password):
        from backend.models import StaffProfile

        User = get_user_model()
        user, _ = User.objects.get_or_create(username=username, defaults={"email": f"{username}@example.com"})
        user.first_name, user.last_name = "Demo", "Owner"
        user.is_staff = user.is_superuser = user.is_active = True  # OWNER: every page, AI included
        user.set_password(password)
        user.save()
        profile, _ = StaffProfile.objects.get_or_create(user=user)
        profile.deleted_at = None
        profile.must_change_password = False
        profile.profile_completed = True
        profile.save()
