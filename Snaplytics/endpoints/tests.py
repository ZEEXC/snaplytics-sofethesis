"""API tests.

Run from the Snaplytics folder:
    python manage.py test endpoints --settings=Snaplytics.settings_test
"""

from datetime import datetime, timedelta
from datetime import timezone as dt_timezone
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.core import mail
from django.core.cache import cache
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APITestCase

from backend.models import (
    ActionLog, Addon, Booking, BookingAddon, Category, Coupon, Customer, KioskSettings,
    Package, StaffProfile,
)
from endpoints.serializers import BookingSerializer


class ViewsPackageTests(APITestCase):
    """endpoints.views is a package; urls.py imports every view from it."""

    def test_every_url_view_is_exported(self):
        import endpoints.views as views

        for name in views.__all__:
            self.assertTrue(hasattr(views, name), name)

    def test_routes_resolve(self):
        for name in (
            "action-logs",
            "recycle-bin",
            "loyalty-settings",
            "kiosk-settings",
            "customer-list",
        ):
            self.assertTrue(reverse(name))


class KioskSettingsTests(APITestCase):
    def setUp(self):
        self.dev = get_user_model().objects.create_user(username="dev", password="pw")
        StaffProfile.objects.update_or_create(
            user=self.dev,
            defaults={"dev_mode": True},
        )
        self.staff = get_user_model().objects.create_user(username="staff", password="pw")

    def test_public_read_returns_default_kiosk_url(self):
        response = self.client.get("/api/kiosk/settings/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["url"], "https://thesis.pinoyflex.tv/kiosk/")

    def test_only_dev_mode_staff_can_change_url(self):
        anonymous = self.client.patch(
            "/api/kiosk/settings/",
            {"url": "https://example.com/kiosk"},
            format="json",
        )
        self.assertEqual(anonymous.status_code, 403)
        self.assertFalse(KioskSettings.objects.filter(pk=1).exists())

        self.client.force_authenticate(self.staff)
        forbidden = self.client.patch(
            "/api/kiosk/settings/",
            {"url": "https://example.com/kiosk"},
            format="json",
        )
        self.assertEqual(forbidden.status_code, 403)
        self.assertFalse(KioskSettings.objects.filter(pk=1).exists())

        self.client.force_authenticate(self.dev)
        target_url = "https://example.com/kiosk?access_token=example-secret"
        updated = self.client.patch(
            "/api/kiosk/settings/",
            {"url": target_url},
            format="json",
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(KioskSettings.objects.get(pk=1).url, target_url)
        action = ActionLog.objects.get(action_type="kiosk_url_updated")
        self.assertNotIn("example-secret", str(action.metadata))

    def test_rejects_non_https_or_credential_urls(self):
        self.client.force_authenticate(self.dev)
        for url in (
            "http://example.com/kiosk",
            "https://user:password@example.com/kiosk",
            "not a URL",
        ):
            with self.subTest(url=url):
                response = self.client.patch(
                    "/api/kiosk/settings/",
                    {"url": url},
                    format="json",
                )
                self.assertEqual(response.status_code, 400)


class CatalogTests(APITestCase):
    def setUp(self):
        cache.clear()  # catalog lists are cached; the test DB rolls back but the cache does not
        Category.objects.create(name="Portraits")
        self.solo = Package.objects.create(category="Portraits", name="Solo", price=1000)
        Package.objects.create(
            category="Portraits", name="Old", price=500, deleted_at=timezone.now()
        )
        Addon.objects.create(name="Extra print", price=100)

    def test_packages_list_excludes_deleted(self):
        response = self.client.get("/api/packages/")
        self.assertEqual(response.status_code, 200)
        names = [p["name"] for p in response.json()]
        self.assertEqual(names, ["Solo"])

    def test_addons_and_categories_list(self):
        self.assertEqual(len(self.client.get("/api/addons/").json()), 1)
        categories = self.client.get("/api/categories/").json()
        self.assertEqual([c["name"] for c in categories], ["Portraits"])

    def test_list_is_cached_until_a_catalog_write(self):
        self.client.get("/api/packages/")
        self.client.get("/api/categories/")
        with self.assertNumQueries(0):
            self.assertEqual(len(self.client.get("/api/packages/").json()), 1)
            self.assertEqual(self.client.get("/api/categories/").json()[0]["name"], "Portraits")
        self.client.force_authenticate(
            get_user_model().objects.create_user(username="staff", password="pw")
        )
        r = self.client.patch(f"/api/packages/{self.solo.pk}/", {"name": "Duo"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.client.force_authenticate(None)
        names = [p["name"] for p in self.client.get("/api/packages/").json()]
        self.assertEqual(names, ["Duo"])


class CustomerListTests(APITestCase):
    def setUp(self):
        staff = get_user_model().objects.create_user(username="staff", password="pw")
        self.client.force_authenticate(staff)
        for i in range(5):
            Customer.objects.create(
                full_name=f"Customer {i}", email=f"c{i}@example.com"
            )

    def test_list_is_paginated(self):
        response = self.client.get("/api/customers/", {"page_size": 2})
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["count"], 5)
        self.assertEqual(len(body["results"]), 2)
        self.assertIsNotNone(body["next"])

    def test_search_and_sort(self):
        body = self.client.get(
            "/api/customers/", {"search": "c3@", "sort": "name-desc"}
        ).json()
        self.assertEqual([c["email"] for c in body["results"]], ["c3@example.com"])

    def _book(self, email):
        customer = Customer.objects.get(email=email)
        return Booking.objects.create(customer=customer, session_status="BOOKED")

    def _emails(self, search):
        body = self.client.get("/api/customers/", {"search": search}).json()
        return sorted(c["email"] for c in body["results"])

    def test_search_by_hash_booking_reference(self):
        booking = self._book("c3@example.com")
        self.assertEqual(self._emails(f"#{booking.pk}"), ["c3@example.com"])
        self.assertEqual(self._emails(f"  # {booking.pk} "), ["c3@example.com"])

    def test_plain_digits_match_customer_id_or_booking_reference(self):
        booking = self._book("c3@example.com")
        self.assertIn("c3@example.com", self._emails(str(booking.pk)))

    def test_unknown_reference_returns_nothing(self):
        self.assertEqual(self._emails("#999999"), [])

    def test_hash_with_text_does_not_error(self):
        response = self.client.get("/api/customers/", {"search": "#abc"})
        self.assertEqual(response.status_code, 200)

    def test_reference_search_does_not_inflate_booking_count(self):
        booking = self._book("c3@example.com")
        self._book("c3@example.com")
        body = self.client.get("/api/customers/", {"search": f"#{booking.pk}"}).json()
        self.assertEqual([c["bookings"] for c in body["results"]], [2])

    def test_list_all_returns_every_customer(self):
        response = self.client.get("/api/customers/all/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()), 5)

    def test_by_email_lookup(self):
        response = self.client.get(
            "/api/customers/by-email/", {"email": "C2@EXAMPLE.COM"}
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["email"], "c2@example.com")
        missing = self.client.get("/api/customers/by-email/", {"email": "no@x.com"})
        self.assertEqual(missing.status_code, 404)


class LoyaltyPointsTests(APITestCase):
    def setUp(self):
        staff = get_user_model().objects.create_user(username="staff", password="pw")
        self.client.force_authenticate(staff)
        Category.objects.create(name="Portraits")
        # Default redeem rate ₱50/point: 300 → 6 points, 1000 → 20 points.
        self.cheap = Package.objects.create(category="Portraits", name="Mini", price=300)
        Package.objects.create(category="Portraits", name="Solo", price=1000)
        self.rich = Customer.objects.create(full_name="Rich", email="r@x.com", loyalty_points=8)
        Customer.objects.create(full_name="Some", email="s@x.com", loyalty_points=2)
        Customer.objects.create(full_name="Zero", email="z@x.com", loyalty_points=0)

    def names(self, **params):
        body = self.client.get("/api/customers/", params).json()
        return [c["name"] for c in body["results"]]

    def test_points_filter_and_sort(self):
        self.assertEqual(self.names(points="can_claim"), ["Rich"])
        self.assertEqual(self.names(points="has", sort="loyaltyPoints-desc"), ["Rich", "Some"])
        self.assertEqual(self.names(points="none"), ["Zero"])
        self.assertEqual(self.names(sort="loyaltyPoints-asc"), ["Zero", "Some", "Rich"])

    def test_sort_blanks_last_and_renewal_sort(self):
        Customer.objects.filter(full_name="Some").update(contact_number="0917")
        self.assertEqual(self.names(sort="contactNo-desc")[0], "Some")
        self.assertEqual(self.names(sort="contactNo-asc")[0], "Some")
        # No Renewal rows: every rate is blank, so renewal sort falls back to id order.
        self.assertEqual(self.names(sort="renewalRate-desc"), self.names(sort="id-asc"))

    def test_ids_only_returns_every_match_unpaged(self):
        body = self.client.get("/api/customers/", {"points": "has", "ids_only": 1, "page_size": 1}).json()
        expected = set(Customer.objects.filter(loyalty_points__gt=0).values_list("customer_id", flat=True))
        self.assertEqual(set(body["ids"]), expected)

    def test_claim_deducts_points_or_rejects(self):
        url = f"/api/customers/{self.rich.pk}/claim-package/"
        ok = self.client.post(url, {"package_id": self.cheap.pk}, format="json")
        self.assertEqual(ok.status_code, 200)
        self.rich.refresh_from_db()
        self.assertEqual(self.rich.loyalty_points, 2)
        self.assertEqual(self.rich.package_id, self.cheap.pk)
        claim = Booking.objects.get(customer=self.rich)
        self.assertTrue(claim.loyalty_claim)
        log_text = ActionLog.objects.get(action_type="customer_loyalty_claim").action_text
        self.assertIn(f"for {self.rich.full_name} (customer #{self.rich.pk})", log_text)
        self.assertIn(f"booking #{claim.pk}", log_text)
        coupon = Coupon.objects.create(code="SAVE10", discount_type="fixed", discount_value=10)
        rejected = self.client.patch(
            f"/api/bookings/{claim.pk}/", {"coupon_id": coupon.pk}, format="json"
        )
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("coupon_id", rejected.json())
        self.assertEqual((claim.session_status, claim.total_price), ("Pending", 0.0))
        # Accepted claims stay out of the renewal and recommendation data.
        claim.session_status = "BOOKED"
        claim.save()
        from backend.renewal_utils import recompute_customer_renewal_profile
        from recommender.service import get_history_based_recommendations

        self.assertEqual(recompute_customer_renewal_profile(self.rich).total_bookings, 0)
        self.assertEqual(get_history_based_recommendations(self.rich.pk), [])
        again = self.client.post(url, {"package_id": self.cheap.pk}, format="json")
        self.assertEqual(again.status_code, 400)
        self.assertEqual(again.json()["code"], "insufficient_loyalty_points")

    def test_denied_claim_refunds_points(self):
        url = f"/api/customers/{self.rich.pk}/claim-package/"
        self.client.post(url, {"package_id": self.cheap.pk}, format="json")
        claim = Booking.objects.get(customer=self.rich)
        self.assertEqual(claim.loyalty_points_spent, 6)
        self.assertEqual(self.client.delete(f"/api/bookings/{claim.pk}/").status_code, 204)
        self.rich.refresh_from_db()
        self.assertEqual(self.rich.loyalty_points, 8)
        self.assertIsNone(self.rich.package_id)

    def test_editing_claim_charges_only_addons(self):
        url = f"/api/customers/{self.rich.pk}/claim-package/"
        self.client.post(url, {"package_id": self.cheap.pk}, format="json")
        claim = Booking.objects.get(customer=self.rich)
        extra = Addon.objects.create(name="Print", price=100)
        edit = self.client.patch(
            f"/api/bookings/{claim.pk}/",
            {"total_price": 400, "addons_input": [{"addonId": extra.pk, "quantity": 2}]},
            format="json",
        )
        self.assertEqual(edit.status_code, 200, edit.content)
        claim.refresh_from_db()
        self.assertEqual(claim.total_price, 200)
        other = Package.objects.get(name="Solo")
        moved = self.client.patch(
            f"/api/bookings/{claim.pk}/", {"package_id": other.pk}, format="json"
        )
        self.assertEqual(moved.status_code, 400)

    def test_deleting_customer_refunds_open_claim(self):
        self.client.post(
            f"/api/customers/{self.rich.pk}/claim-package/",
            {"package_id": self.cheap.pk},
            format="json",
        )
        admin = get_user_model().objects.create_user(
            username="admin", password="pw", is_staff=True
        )
        self.client.force_authenticate(admin)
        response = self.client.delete(f"/api/customers/{self.rich.pk}/")
        self.assertIn(response.status_code, (200, 204), response.content)
        self.rich.refresh_from_db()
        self.assertEqual(self.rich.loyalty_points, 8)
        self.assertEqual(Booking.objects.get(customer=self.rich).session_status, "Cancelled")

    def test_cancelled_claim_refunds_once(self):
        url = f"/api/customers/{self.rich.pk}/claim-package/"
        self.client.post(url, {"package_id": self.cheap.pk}, format="json")
        claim = Booking.objects.get(customer=self.rich)
        status_url = f"/api/bookings/{claim.pk}/status/"
        for _ in range(2):
            self.client.patch(status_url, {"session_status": "Cancelled"}, format="json")
        self.rich.refresh_from_db()
        self.assertEqual(self.rich.loyalty_points, 8)


    def test_eligible_list_matches_can_claim_with_packages(self):
        body = self.client.get("/api/loyalty/eligible/").json()
        self.assertEqual(body["count"], 1)
        row = body["results"][0]
        self.assertEqual((row["name"], row["points"]), ("Rich", 8.0))
        self.assertNotIn("consent", row)
        # 8 points: Mini (6) yes, Solo (20) no
        self.assertEqual([p["name"] for p in row["packages"]], ["Mini"])
        self.assertEqual(row["packages"][0]["points_cost"], 6.0)
        self.assertEqual(body["count"], len(self.names(points="can_claim")))

    def test_eligible_email_personalises_and_skips(self):
        Customer.objects.filter(full_name="Rich").update(full_name="<b>Rich</b>")
        # Photo-consent "I Disagree" must NOT block email; a missing address must
        disagreed = Customer.objects.create(full_name="Shy", email="shy@x.com", loyalty_points=30, consent="I Disagree")
        no_email = Customer.objects.create(full_name="Nomail", email=None, loyalty_points=30)
        some = Customer.objects.get(full_name="Some")  # 2 points: not eligible
        resp = self.client.post(
            "/api/loyalty/eligible/email/",
            {
                "customer_ids": [self.rich.pk, disagreed.pk, no_email.pk, some.pk],
                "subject": "Hi {customer_name}, you have {current_points} points",
                "html_body": "<p>Hello {customer_name}</p>{claimable_packages}",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["sent_count"], 2)
        reasons = {s["id"]: s["reason"] for s in body["skipped"]}
        self.assertNotIn(disagreed.pk, reasons)
        self.assertEqual(reasons[no_email.pk], "No email address")
        self.assertEqual(reasons[some.pk], "No longer has enough points")
        self.assertEqual(sorted(m.to[0] for m in mail.outbox), ["r@x.com", "shy@x.com"])
        msg = next(m for m in mail.outbox if m.to == ["r@x.com"])
        self.assertEqual(msg.subject, "Hi <b>Rich</b>, you have 8 points")
        html = msg.alternatives[0][0]
        self.assertIn("Hello &lt;b&gt;Rich&lt;/b&gt;", html)  # name escaped in HTML
        self.assertIn("<li>Mini &mdash; 6 points</li>", html)
        self.assertNotIn("Solo", html)
        self.assertIn("Mini (6 points)", msg.body)
        self.assertTrue(ActionLog.objects.filter(action_type="loyalty_email_sent").exists())

    def test_eligible_email_requires_auth_and_fields(self):
        self.assertEqual(
            self.client.post("/api/loyalty/eligible/email/", {"customer_ids": []}, format="json").status_code, 400
        )
        self.client.force_authenticate(None)
        self.assertIn(self.client.get("/api/loyalty/eligible/").status_code, (401, 403))


class LoyaltyRateRecalculationTests(APITestCase):
    """Changing the earn rate re-prices points earned from completed bookings."""

    def setUp(self):
        admin = get_user_model().objects.create_user(username="admin", password="pw", is_staff=True)
        self.client.force_authenticate(admin)
        # Default earn rate ₱100/pt. Ana: two credited bookings (₱2,000 + ₱1,000 = 30 pts)
        # plus 5 pts from elsewhere (e.g. imported); then spent 6 on a claim → 29.
        self.ana = Customer.objects.create(full_name="Ana", email="a@x.com", loyalty_points=29)
        Booking.objects.create(customer=self.ana, total_price=2000, session_status="BOOKED", loyalty_points_credited=True)
        Booking.objects.create(customer=self.ana, total_price=1000, session_status="BOOKED", loyalty_points_credited=True)
        Booking.objects.create(customer=self.ana, total_price=0, session_status="BOOKED",
                               loyalty_claim=True, loyalty_points_spent=6)
        # Not credited yet (pending): must not count
        Booking.objects.create(customer=self.ana, total_price=5000, session_status="Pending")
        # Ben: earned 10, spent all 10 → 0
        self.ben = Customer.objects.create(full_name="Ben", email="b@x.com", loyalty_points=0)
        Booking.objects.create(customer=self.ben, total_price=1000, session_status="BOOKED", loyalty_points_credited=True)

    def patch(self, **data):
        return self.client.patch("/api/loyalty-settings/", data, format="json")

    def test_halving_earn_rate_doubles_earned_points_only(self):
        resp = self.patch(pesos_per_point_earn=50)
        self.assertEqual(resp.status_code, 200)
        self.ana.refresh_from_db()
        self.ben.refresh_from_db()
        # Earned 30 → 60 (+30); the 5 extra and the 6 spent stay → 59
        self.assertEqual(self.ana.loyalty_points, Decimal("59.0"))
        self.assertEqual(self.ben.loyalty_points, Decimal("10.0"))
        self.assertEqual(resp.json()["recalculated"]["affected"], 2)

    def test_round_trip_restores_balances(self):
        self.patch(pesos_per_point_earn=50)
        self.patch(pesos_per_point_earn=100)
        self.ana.refresh_from_db()
        self.assertEqual(self.ana.loyalty_points, Decimal("29.0"))

    def test_raising_rate_floors_at_zero(self):
        resp = self.patch(pesos_per_point_earn=200)  # Ben: 0 + (5 - 10) → floored at 0
        self.ben.refresh_from_db()
        self.ana.refresh_from_db()
        self.assertEqual(self.ben.loyalty_points, Decimal("0.0"))
        self.assertEqual(self.ana.loyalty_points, Decimal("14.0"))  # 29 - 15
        self.assertEqual(resp.json()["recalculated"]["floored"], 0)  # Ben was already 0 → unchanged
        self.assertEqual(resp.json()["recalculated"]["affected"], 1)

    def test_redeem_rate_change_reprices_claims(self):
        Category.objects.create(name="Portraits")
        pkg = Package.objects.create(category="Portraits", name="Mini", price=300)
        # Claimed at ₱50/pt → 6 points spent; Ana's existing claim (no package) is left alone
        cara = Customer.objects.create(full_name="Cara", email="c@x.com", loyalty_points=Decimal("10"))
        claim = Booking.objects.create(customer=cara, package=pkg, total_price=0, session_status="BOOKED",
                                       loyalty_claim=True, loyalty_points_spent=Decimal("6"))
        refunded = Booking.objects.create(customer=cara, package=pkg, total_price=0, session_status="Cancelled",
                                          loyalty_claim=True, loyalty_points_spent=Decimal("0"))

        # Cheaper to claim (₱100/pt → 3 pts): Cara gets 3 back
        resp = self.patch(pesos_per_point_redeem=100)
        self.assertEqual(resp.json()["recalculated"]["claims_repriced"], 1)
        cara.refresh_from_db(); claim.refresh_from_db(); refunded.refresh_from_db()
        self.assertEqual((cara.loyalty_points, claim.loyalty_points_spent), (Decimal("13.0"), Decimal("3.0")))
        self.assertEqual(refunded.loyalty_points_spent, Decimal("0.0"))

        # Dearer (₱25/pt → 12 pts): 9 more taken
        self.patch(pesos_per_point_redeem=25)
        cara.refresh_from_db(); claim.refresh_from_db()
        self.assertEqual((cara.loyalty_points, claim.loyalty_points_spent), (Decimal("4.0"), Decimal("12.0")))

        # Earned points are untouched by a claim-rate change
        self.ana.refresh_from_db()
        self.assertEqual(self.ana.loyalty_points, Decimal("29.0"))

        # Preview is a dry run
        body = self.client.post("/api/loyalty-settings/preview/", {"pesos_per_point_redeem": 50}, format="json").json()
        self.assertEqual(body["claims_repriced"], 1)
        cara.refresh_from_db()
        self.assertEqual(cara.loyalty_points, Decimal("4.0"))

    def test_staff_cannot_change_or_preview_rates(self):
        staff = get_user_model().objects.create_user(username="staffer", password="pw")  # STAFF role
        self.client.force_authenticate(staff)
        self.assertEqual(self.patch(pesos_per_point_earn=50).status_code, 403)
        self.assertEqual(self.patch(pesos_per_point_redeem=25).status_code, 403)
        preview = self.client.post("/api/loyalty-settings/preview/", {"pesos_per_point_earn": 50}, format="json")
        self.assertEqual(preview.status_code, 403)
        self.assertEqual(self.client.get("/api/loyalty-settings/").status_code, 200)  # can still read
        self.ana.refresh_from_db()
        self.assertEqual(self.ana.loyalty_points, Decimal("29.0"))

    def test_preview_is_a_dry_run(self):
        body = self.client.post("/api/loyalty-settings/preview/", {"pesos_per_point_earn": 50}, format="json").json()
        self.assertEqual(body["affected"], 2)
        self.assertEqual(body["examples"][0], {"id": self.ana.pk, "name": "Ana", "before": 29.0, "after": 59.0})
        self.ana.refresh_from_db()
        self.assertEqual(self.ana.loyalty_points, Decimal("29.0"))


class LoyaltyStaleRateTests(APITestCase):
    """The rate was changed in the past without re-pricing: saved ₱50, balances earned at ₱100."""

    def setUp(self):
        from backend.models import LoyaltySettings

        admin = get_user_model().objects.create_user(username="admin", password="pw", is_staff=True)
        self.client.force_authenticate(admin)
        LoyaltySettings.objects.update_or_create(
            pk=1, defaults={"pesos_per_point_earn": Decimal("50"), "pesos_per_point_redeem": Decimal("100")}
        )
        ActionLog.objects.create(
            action_type="loyalty_settings_updated", action_text="old change",
            metadata={"previous_pesos_per_point_earn": "100.00", "pesos_per_point_earn": "50.00"},
        )
        self.customers = []
        for i, totals in enumerate([[6790], [2000, 3250], [1000]]):
            earned = sum(Decimal(t) / 100 for t in totals)  # earned at ₱100
            c = Customer.objects.create(full_name=f"C{i}", email=f"c{i}@x.com", loyalty_points=earned)
            for t in totals:
                Booking.objects.create(customer=c, total_price=t, session_status="BOOKED", loyalty_points_credited=True)
            self.customers.append(c)
        # One customer with a manual -13 adjustment (balance below the booking ledger)
        self.adjusted = Customer.objects.create(full_name="Adj", email="adj@x.com", loyalty_points=Decimal("7"))
        Booking.objects.create(customer=self.adjusted, total_price=2000, session_status="BOOKED", loyalty_points_credited=True)

    def balances(self):
        return [Customer.objects.get(pk=c.pk).loyalty_points for c in self.customers + [self.adjusted]]

    def test_preview_detects_real_basis_and_does_not_zero_balances(self):
        body = self.client.post("/api/loyalty-settings/preview/", {"pesos_per_point_earn": 100}, format="json").json()
        self.assertEqual(body["basis_rate"], 100.0)
        self.assertEqual(body["affected"], 0)  # balances already reflect ₱100

    def test_saving_same_rate_aligns_balances_and_is_idempotent(self):
        before = self.balances()
        resp = self.client.patch("/api/loyalty-settings/", {"pesos_per_point_earn": 50}, format="json")
        self.assertEqual(resp.json()["recalculated"]["basis_rate"], 100.0)
        after = self.balances()
        self.assertEqual(after[:3], [b * 2 for b in before[:3]])  # ₱50/pt = double
        self.assertEqual(after[3], Decimal("27.0"))  # 40 at ₱50, adjustment of -13 kept
        again = self.client.patch("/api/loyalty-settings/", {"pesos_per_point_earn": 50}, format="json")
        self.assertEqual(again.json()["recalculated"]["affected"], 0)
        self.assertEqual(self.balances(), after)
        # And back to ₱100 restores the originals
        self.client.patch("/api/loyalty-settings/", {"pesos_per_point_earn": 100}, format="json")
        self.assertEqual(self.balances(), before)


class AiCustomersContextTests(APITestCase):
    def test_customer_context_has_stats_but_no_personal_details(self):
        import json

        from endpoints.views.ai import _catalog_context, _customers_context

        pkg = Package.objects.create(category="Portraits", name="Solo", price=1000)
        ana = Customer.objects.create(
            full_name="Ana Secret", email="ana.secret@example.com",
            contact_number="09171234567", instagram_handle="@anasecret",
        )
        Customer.objects.create(full_name="Ben Hidden", email="ben.hidden@example.com")
        for days in (30, 400):
            Booking.objects.create(
                customer=ana, package=pkg, session_status="BOOKED", total_price=1500,
                session_date=timezone.now() - timedelta(days=days),
            )

        ctx = _customers_context(_catalog_context())
        dumped = json.dumps(ctx, default=str)
        for secret in ("Ana Secret", "ana.secret", "09171234567", "anasecret", "Ben Hidden", "ben.hidden"):
            self.assertNotIn(secret, dumped)
        self.assertEqual(ctx["customers"], 2)
        self.assertEqual(ctx["repeat_customers"], 1)
        self.assertEqual(ctx["top_spenders"][0]["id"], ana.customer_id)
        self.assertEqual(ctx["top_spenders"][0]["spent"], 3000)


class ActionLogPagingTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.admin = user_model.objects.create_user(
            username="admin", password="pw", is_staff=True
        )
        self.staff = user_model.objects.create_user(username="staff", password="pw")
        now = timezone.now()
        # 7 visible logs (newest first: log 6 ... log 0) plus 3 coupon logs.
        for i in range(7):
            ActionLog.objects.create(
                action_type="customer_created",
                action_text=f"log {i}",
                created_at=now - timedelta(minutes=100 - i),
            )
        for i in range(3):
            ActionLog.objects.create(
                action_type="coupon_sent",
                action_text=f"coupon {i}",
                created_at=now - timedelta(minutes=50 - i),
            )

    def get_logs(self, **params):
        self.client.force_authenticate(self.admin)
        response = self.client.get("/api/action-logs/", params)
        self.assertEqual(response.status_code, 200)
        return [row["action_text"] for row in response.json()]

    def test_requires_admin_or_owner(self):
        self.client.force_authenticate(self.staff)
        self.assertEqual(self.client.get("/api/action-logs/").status_code, 403)

    def test_offset_pages_do_not_overlap(self):
        params = {"limit": 3, "exclude_type_prefix": "coupon_"}
        page1 = self.get_logs(offset=0, **params)
        page2 = self.get_logs(offset=3, **params)
        page3 = self.get_logs(offset=6, **params)
        self.assertEqual(page1, ["log 6", "log 5", "log 4"])
        self.assertEqual(page2, ["log 3", "log 2", "log 1"])
        self.assertEqual(page3, ["log 0"])

    def test_exclude_prefix_is_optional(self):
        self.assertEqual(len(self.get_logs(limit=50)), 10)
        self.assertEqual(len(self.get_logs(limit=50, exclude_type_prefix="coupon_")), 7)

    def test_bad_offset_falls_back_to_zero(self):
        self.assertEqual(self.get_logs(limit=1, offset="x"), ["coupon 2"])

    def test_with_count_returns_total_and_page(self):
        self.client.force_authenticate(self.admin)
        response = self.client.get(
            "/api/action-logs/",
            {"limit": 3, "offset": 3, "exclude_type_prefix": "coupon_", "with_count": "1"},
        )
        body = response.json()
        self.assertEqual(body["count"], 7)
        self.assertEqual([r["action_text"] for r in body["results"]], ["log 3", "log 2", "log 1"])


class KioskAccessTests(APITestCase):
    """Without a login, only what the customer kiosk needs is allowed."""

    def setUp(self):
        cache.clear()
        self.package = Package.objects.create(category="Portraits", name="Solo", price=1000)
        self.customer = Customer.objects.create(full_name="Ana", email="ana@example.com")
        self.booking = Booking.objects.create(
            customer=self.customer, package=self.package, session_status="Pending"
        )
        self.staff = get_user_model().objects.create_user(username="staff", password="pw")

    def assertDenied(self, response):
        self.assertIn(response.status_code, (401, 403), response.content)

    def test_kiosk_can_read_catalog(self):
        for url in ("/api/packages/", "/api/categories/", "/api/addons/",
                    f"/api/packages/{self.package.pk}/"):
            self.assertEqual(self.client.get(url).status_code, 200, url)

    def test_kiosk_can_find_or_create_customer(self):
        found = self.client.get("/api/customers/by-email/", {"email": "ana@example.com"})
        self.assertEqual(found.status_code, 200)
        created = self.client.post(
            "/api/customers/",
            {"name": "Ben", "email": "ben@example.com", "consent": "I Agree"},
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.content)

    def test_kiosk_booking_is_always_pending(self):
        response = self.client.post(
            f"/api/customers/{self.customer.pk}/bookings/",
            {"package_id": self.package.pk, "session_status": "BOOKED", "total_price": 1000},
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.content)
        booking = Booking.objects.exclude(pk=self.booking.pk).get()
        self.assertEqual(booking.session_status, "Pending")

    def test_anonymous_cannot_read_customers_or_bookings(self):
        for url in ("/api/customers/", "/api/customers/all/",
                    f"/api/customers/{self.customer.pk}/",
                    f"/api/customers/{self.customer.pk}/bookings/",
                    "/api/bookings/"):
            self.assertDenied(self.client.get(url))

    def test_anonymous_cannot_change_data(self):
        c, b, p = self.customer.pk, self.booking.pk, self.package.pk
        self.assertDenied(self.client.delete(f"/api/customers/{c}/"))
        self.assertDenied(self.client.put(f"/api/customers/{c}/", {"name": "X"}, format="json"))
        self.assertDenied(self.client.post("/api/customers/bulk-delete/", {"ids": [c]}, format="json"))
        self.assertDenied(self.client.delete(f"/api/customers/{c}/bookings/{b}/"))
        self.assertDenied(self.client.delete(f"/api/bookings/{b}/"))
        self.assertDenied(self.client.patch(f"/api/bookings/{b}/status/", {"status": "Cancelled"}, format="json"))
        self.assertDenied(self.client.post("/api/packages/", {"name": "X"}, format="json"))
        self.assertDenied(self.client.patch(f"/api/packages/{p}/", {"price": 1}, format="json"))
        self.assertDenied(self.client.delete(f"/api/packages/{p}/"))
        self.assertTrue(Customer.objects.filter(pk=c, deleted_at__isnull=True).exists())
        self.assertTrue(Booking.objects.filter(pk=b).exists())
        self.assertTrue(Package.objects.filter(pk=p, deleted_at__isnull=True).exists())

    def test_staff_can_manage_bookings(self):
        self.client.force_authenticate(self.staff)
        self.assertEqual(self.client.get("/api/bookings/").status_code, 200)
        response = self.client.delete(f"/api/customers/{self.customer.pk}/bookings/{self.booking.pk}/")
        self.assertIn(response.status_code, (200, 204), response.content)


class BookingTotalTests(APITestCase):
    """A booking's total, discount and add-ons, as the kiosk sends them."""

    def setUp(self):
        self.package = Package.objects.create(category="Portraits", name="Solo", price=249)
        self.addon = Addon.objects.create(name="All Soft Copies", price=250)
        self.customer = Customer.objects.create(full_name="Ana", email="ana@example.com")
        self.url = f"/api/customers/{self.customer.pk}/bookings/"

    def book(self, **extra):
        return self.client.post(self.url, {"package_id": self.package.pk, **extra}, format="json")

    def test_negative_addon_quantity_is_rejected(self):
        response = self.book(addons_input=[{"addonId": self.addon.pk, "quantity": -3}])
        self.assertEqual(response.status_code, 400, response.content)
        self.assertFalse(Booking.objects.exists())

    def test_addons_are_added_to_the_total(self):
        response = self.book(addons_input=[{"addonId": self.addon.pk, "quantity": 2}])
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(Booking.objects.get().total_price, 249 + 2 * 250)

    def test_fixed_coupon_never_makes_the_total_negative(self):
        coupon = Coupon.objects.create(code="BIG500", discount_type="fixed", discount_value=500)
        response = self.book(coupon_id=coupon.pk)
        self.assertEqual(response.status_code, 201, response.content)
        booking = Booking.objects.get()
        self.assertEqual(booking.total_price, 0)
        self.assertEqual(booking.coupon_discount_amount, 249)

    def test_percent_discount_note_shows_the_amount_taken_off(self):
        booking = Booking.objects.create(
            customer=self.customer, package=self.package, total_price=224.1, discounts="-10%"
        )
        self.assertAlmostEqual(BookingSerializer(booking).data["discount"], 24.9)


class BookingsPageTests(APITestCase):
    """GET /api/bookings/ filters for the staff Bookings page."""

    def setUp(self):
        cache.clear()
        self.client.force_authenticate(get_user_model().objects.create_user(username="staff", password="pw"))
        ana = Customer.objects.create(full_name="Ana", email="ana@example.com")
        bo = Customer.objects.create(full_name="Bo", email="bo@example.com")
        dec = datetime(2026, 12, 5, 3, tzinfo=dt_timezone.utc)
        nov = datetime(2026, 11, 20, 3, tzinfo=dt_timezone.utc)
        self.done = Booking.objects.create(customer=ana, session_date=dec, total_price=500, session_status="BOOKED")
        self.imported = Booking.objects.create(customer=bo, session_date=dec, total_price=300)
        self.cancelled = Booking.objects.create(customer=bo, session_date=dec, total_price=999, session_status="Cancelled")
        # No session date: falls back to created_at.
        self.pending = Booking.objects.create(customer=ana, created_at=dec, total_price=100, session_status="Pending")
        self.old = Booking.objects.create(customer=ana, session_date=nov, total_price=700, session_status="BOOKED")

    def get(self, **params):
        response = self.client.get("/api/bookings/", params)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def ids(self, data):
        return [row["id"] for row in data["results"]]

    def test_date_range_uses_session_date_else_created_at(self):
        data = self.get(date_from="2026-12-01T00:00:00Z", date_to="2027-01-01T00:00:00Z")
        self.assertEqual(
            sorted(self.ids(data)),
            sorted([self.done.pk, self.imported.pk, self.cancelled.pk, self.pending.pk]),
        )

    def test_summary_counts_every_status_and_done_revenue(self):
        data = self.get(date_from="2026-12-01T00:00:00Z", status="Pending", with_summary=1)
        self.assertEqual(self.ids(data), [self.pending.pk])
        self.assertEqual(
            data["summary"],
            {"total": 4, "pending": 1, "ongoing": 0, "done": 2, "cancelled": 1, "revenue": 800},
        )

    def test_booked_status_includes_imported_bookings(self):
        data = self.get(status="BOOKED", date_from="2026-12-01T00:00:00Z")
        self.assertEqual(sorted(self.ids(data)), sorted([self.done.pk, self.imported.pk]))

    def test_ordering_and_search(self):
        data = self.get(ordering="-total")
        self.assertEqual(self.ids(data)[0], self.cancelled.pk)
        self.assertEqual(self.ids(self.get(search=f"#{self.old.pk}")), [self.old.pk])
        self.assertEqual(sorted(self.ids(self.get(search="bo"))), sorted([self.imported.pk, self.cancelled.pk]))

    def test_bad_params_are_ignored(self):
        data = self.get(date_from="2026-13-45T00:00:00Z", ordering="password")
        self.assertEqual(len(data["results"]), 5)


class ActionLogBookingRefTests(APITestCase):
    def setUp(self):
        cache.clear()  # same ?q= URL across tests would hit the response cache
        self.admin = get_user_model().objects.create_user(
            username="admin", password="pw", is_staff=True
        )
        ActionLog.objects.create(action_type="booking_created", action_text="Ana created booking #12 for Ana")
        ActionLog.objects.create(action_type="booking_created", action_text="Ana created booking #120 for Bo")
        ActionLog.objects.create(
            action_type="coupon_applied", action_text="Coupon applied",
            metadata={"booking_id": 12},
        )

    def search(self, q):
        self.client.force_authenticate(self.admin)
        response = self.client.get("/api/action-logs/", {"q": q})
        self.assertEqual(response.status_code, 200)
        return sorted(r["action_text"] for r in response.json())

    def test_hash_reference_is_exact_and_uses_metadata(self):
        self.assertEqual(
            self.search("#12"),
            ["Ana created booking #12 for Ana", "Coupon applied"],
        )

    def test_hash_reference_ignores_other_record_numbers(self):
        ActionLog.objects.create(
            action_type="customer_loyalty_claim",
            action_text="Ana claimed package 'Mini' for Bo (customer #12), booking #9 (6 points)",
            metadata={"booking_id": 9},
        )
        ActionLog.objects.create(
            action_type="bookings_import_batch", action_text="Ana imported 2 booking(s): #12, #13",
            metadata={"created_ids": [12, 13]},
        )
        self.assertEqual(
            self.search("#12"),
            ["Ana created booking #12 for Ana", "Ana imported 2 booking(s): #12, #13", "Coupon applied"],
        )

    def test_plain_text_search_unchanged(self):
        self.assertEqual(len(self.search("created booking")), 2)

    def test_hash_with_text_does_not_error(self):
        self.search("#abc")


class ActionLogLabelTests(APITestCase):
    """Bulk actions name who they touched, not just how many."""

    def setUp(self):
        self.admin = get_user_model().objects.create_user(
            username="admin", password="pw", is_staff=True
        )
        self.client.force_authenticate(self.admin)
        self.ana = Customer.objects.create(full_name="Ana", email="ana@example.com")
        self.bo = Customer.objects.create(full_name="Bo", email="bo@example.com")

    def last_log(self, action_type):
        return ActionLog.objects.filter(action_type=action_type).latest("id").action_text

    def test_names_summary_dedupes_and_caps(self):
        from endpoints.views._common import _names_summary

        self.assertEqual(_names_summary(["Ana", "Bo", "", None, "Ana", "Cy", "Di"]), "Ana, Bo, Cy +1 more")
        self.assertEqual(_names_summary([]), "")

    def test_bulk_recycle_names_customers(self):
        self.client.post(
            "/api/customers/bulk-delete/", {"ids": [self.ana.pk, self.bo.pk]}, format="json"
        )
        self.assertTrue(
            self.last_log("customers_bulk_recycled").endswith("to Internal Records: Ana, Bo")
        )

    def test_coupon_register_names_customers(self):
        coupon = Coupon.objects.create(code="SAVE10", discount_type="fixed", discount_value=10)
        self.client.post(
            f"/api/coupons/{coupon.pk}/send/", {"customer_ids": [self.ana.pk]}, format="json"
        )
        self.assertTrue(self.last_log("coupon_registered").endswith("1 customer(s): Ana"))

    def test_import_lists_booking_references(self):
        self.client.post(
            "/api/bookings/import-batch/",
            {"rows": [{"customer_id": self.ana.pk, "total_price": 100}]},
            format="json",
        )
        booking = Booking.objects.get(customer=self.ana)
        self.assertIn(f": #{booking.pk}", self.last_log("bookings_import_batch"))


class KioskConfirmationEmailTests(APITestCase):
    url = "/api/kiosk/send-booking-confirmation/"

    def setUp(self):
        package = Package.objects.create(category="Portraits", name="Solo", price=249)
        customer = Customer.objects.create(full_name="Ana", email="ana@example.com")
        self.booking = Booking.objects.create(
            customer=customer, package=package, session_status="Pending"
        )

    def test_fresh_kiosk_booking_is_confirmed_without_showing_the_email(self):
        response = self.client.post(self.url, {"booking_id": self.booking.pk}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json()["sent"])
        self.assertNotIn("customer_email", response.json())
        self.assertEqual(len(mail.outbox), 1)

    def test_old_or_accepted_bookings_are_not_emailed(self):
        Booking.objects.filter(pk=self.booking.pk).update(
            created_at=timezone.now() - timedelta(hours=1)
        )
        old = self.client.post(self.url, {"booking_id": self.booking.pk}, format="json")
        Booking.objects.filter(pk=self.booking.pk).update(
            created_at=timezone.now(), session_status="BOOKED"
        )
        accepted = self.client.post(self.url, {"booking_id": self.booking.pk}, format="json")
        self.assertEqual((old.status_code, accepted.status_code), (403, 403))
        self.assertEqual(len(mail.outbox), 0)


class CouponEmailPersonalisationTests(APITestCase):
    """Send Coupon email fills customer + coupon variables per recipient."""

    def setUp(self):
        staff = get_user_model().objects.create_user(username="staff", password="pw")
        self.client.force_authenticate(staff)
        # 23:30 UTC on Dec 30 is already Dec 31 in Manila (UTC+8)
        expires = datetime(2026, 12, 30, 23, 30, tzinfo=dt_timezone.utc)
        self.coupon = Coupon.objects.create(
            code="SNAPSNAP", discount_type="percent", discount_value=20,
            max_discount_amount=5000, expires_at=expires,
        )
        self.ana = Customer.objects.create(full_name="<b>Ana</b>", email="ana@x.com")
        self.ben = Customer.objects.create(full_name="", email="ben@x.com")
        self.url = f"/api/coupons/{self.coupon.pk}/send-email/"

    def test_html_email_is_personalised_and_escaped(self):
        resp = self.client.post(self.url, {
            "customer_ids": [self.ana.pk, self.ben.pk],
            "subject": "{customer_name}, here's {{coupon_code}}",
            "body": "",
            "html_body": "<p>Hi {customer_name}! Use {{code}} / {{coupon}}: {{coupon_details}}</p>",
        }, format="json")
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["sent_count"], 2)
        ana = next(m for m in mail.outbox if m.to == ["ana@x.com"])
        ben = next(m for m in mail.outbox if m.to == ["ben@x.com"])
        self.assertEqual(ana.subject, "<b>Ana</b>, here's SNAPSNAP")
        html = ana.alternatives[0][0]
        self.assertIn("Hi &lt;b&gt;Ana&lt;/b&gt;! Use SNAPSNAP / SNAPSNAP", html)
        self.assertIn("20% off (up to ₱5,000) · valid until Dec 31, 2026", html)
        self.assertIn("Hi <b>Ana</b>!", ana.body)  # text part: unescaped, no tags from template
        self.assertEqual(ben.subject, "there, here's SNAPSNAP")

    def test_plain_text_email_and_name_is_not_rescanned(self):
        self.ana.full_name = "{{code}}"
        self.ana.save()
        Coupon.objects.filter(pk=self.coupon.pk).update(
            discount_type="fixed", discount_value=500, expires_at=None
        )
        resp = self.client.post(self.url, {
            "customer_ids": [self.ana.pk],
            "subject": "Hello",
            "body": "Dear {{ customer_name }}, {{coupon_details}}",
        }, format="json")
        self.assertEqual(resp.status_code, 200, resp.content)
        msg = mail.outbox[0]
        self.assertEqual(msg.body, "Dear {{code}}, ₱500 off")
        self.assertEqual(msg.alternatives, [])

    def test_starter_template_discount_and_expires_are_filled(self):
        # Starter templates (and older saved ones) use {{discount}} and {{expires}}
        resp = self.client.post(self.url, {
            "customer_ids": [self.ben.pk],
            "subject": "{{discount}} for you",
            "body": "Code {{code}} ({{discount}}), valid until: {{expires}}",
        }, format="json")
        self.assertEqual(resp.status_code, 200, resp.content)
        msg = mail.outbox[0]
        self.assertEqual(msg.subject, "20% off (up to ₱5,000) for you")
        self.assertEqual(msg.body, "Code SNAPSNAP (20% off (up to ₱5,000)), valid until: Dec 31, 2026")
        Coupon.objects.filter(pk=self.coupon.pk).update(expires_at=None)
        mail.outbox.clear()
        self.client.post(self.url, {"customer_ids": [self.ben.pk], "subject": "x", "body": "{{expires}}"}, format="json")
        self.assertEqual(mail.outbox[0].body, "No end date")


class InternalRecordsRestoreTests(APITestCase):
    """Only ADMIN (is_staff) or OWNER (superuser) can restore from Internal Records."""

    def setUp(self):
        self.coupon = Coupon.objects.create(
            code="GONE", discount_type="percent", discount_value=10, deleted_at=timezone.now()
        )
        self.url = f"/api/coupons/{self.coupon.pk}/restore/"

    def test_plain_staff_cannot_restore(self):
        self.client.force_authenticate(get_user_model().objects.create_user(username="staff", password="pw"))
        self.assertEqual(self.client.post(self.url).status_code, 403)
        self.assertEqual(self.client.get("/api/recycle-bin/").status_code, 403)
        self.coupon.refresh_from_db()
        self.assertIsNotNone(self.coupon.deleted_at)

    def test_admin_and_owner_can_restore(self):
        admin = get_user_model().objects.create_user(username="admin", password="pw", is_staff=True)
        self.client.force_authenticate(admin)
        self.assertEqual(self.client.post(self.url).status_code, 200)
        self.coupon.refresh_from_db()
        self.assertIsNone(self.coupon.deleted_at)
        self.coupon.deleted_at = timezone.now()
        self.coupon.save()
        owner = get_user_model().objects.create_superuser(username="owner", password="pw")
        self.client.force_authenticate(owner)
        self.assertEqual(self.client.post(self.url).status_code, 200)


class AiEndpointTests(APITestCase):
    """Groq is mocked; no network calls."""

    def setUp(self):
        self.coupon = Coupon.objects.create(code="SAVE10", discount_type="percent", discount_value=10)
        self.admin = get_user_model().objects.create_user(
            username="ai-admin", password="pw", is_staff=True
        )

    @staticmethod
    def _groq_reply(content):
        import io
        import json

        body = json.dumps({"choices": [{"message": {"content": json.dumps(content)}}]})
        return io.BytesIO(body.encode("utf-8"))

    def test_staff_forbidden(self):
        self.client.force_authenticate(
            get_user_model().objects.create_user(username="ai-staff", password="pw")
        )
        self.assertEqual(self.client.get("/api/ai/insights/").status_code, 403)
        r = self.client.post("/api/ai/coupon-html/", {"coupon_id": self.coupon.pk}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_missing_key_returns_503(self):
        from unittest import mock

        self.client.force_authenticate(self.admin)
        with mock.patch.dict("os.environ", {"GROQ_API_KEY": ""}):
            r = self.client.post(
                "/api/ai/coupon-html/", {"coupon_id": self.coupon.pk}, format="json"
            )
        self.assertEqual(r.status_code, 503)

    def test_coupon_html_strips_script_and_keeps_token(self):
        from unittest import mock

        self.client.force_authenticate(self.admin)
        reply = {
            "subject": "Promo",
            "html_body": '<div onclick="x()" style=\\"color:red\\">Use {{code}}<script>alert(1)</script></div>',
        }
        with mock.patch.dict("os.environ", {"GROQ_API_KEY": "test"}), mock.patch(
            "backend.groq_client.urllib.request.urlopen", return_value=self._groq_reply(reply)
        ) as urlopen:
            r = self.client.post(
                "/api/ai/coupon-html/",
                {"coupon_id": self.coupon.pk, "prompt": "summer promo", "layout": "hero-ticket"},
                format="json",
            )
        self.assertEqual(r.status_code, 200)
        html = r.json()["html_body"]
        self.assertIn("{{code}}", html)
        self.assertNotIn("<script", html)
        self.assertNotIn("onclick", html)
        self.assertIn('style="color:red"', html)  # double-escaped quotes are repaired
        sent = urlopen.call_args[0][0].data.decode("utf-8")
        self.assertNotIn("SAVE10", sent)  # the real code never leaves the server

    def test_insights_returns_list(self):
        import json
        from unittest import mock

        from rest_framework.response import Response

        self.client.force_authenticate(self.admin)
        fake = Response({"risk_overview": {"likely": 1}, "package_popularity": {"datasets": []}})
        reply = {"insights": [{"title": "T", "detail": "D", "action": "A"}]}
        with mock.patch.dict("os.environ", {"GROQ_API_KEY": "test"}), mock.patch(
            "endpoints.views.ai.dashboard_analytics", return_value=fake
        ), mock.patch(
            "backend.groq_client.urllib.request.urlopen", return_value=self._groq_reply(reply)
        ) as urlopen:
            r = self.client.get("/api/ai/insights/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["insights"], [{"title": "T", "detail": "D", "action": "A"}])
        self.assertIn("next_months", json.loads(urlopen.call_args[0][0].data)["messages"][1]["content"])

    def test_gift_card_is_server_rendered(self):
        from unittest import mock

        self.client.force_authenticate(self.admin)
        reply = {"headline": "<b>Hi</b>", "dark": "red", "mid": "#e84a6f", "subject": "Gift"}
        with mock.patch.dict("os.environ", {"GROQ_API_KEY": "test"}), mock.patch(
            "backend.groq_client.urllib.request.urlopen", return_value=self._groq_reply(reply)
        ):
            r = self.client.post(
                "/api/ai/coupon-html/",
                {"coupon_id": self.coupon.pk, "layout": "gift-card"},
                format="json",
            )
        self.assertEqual(r.status_code, 200)
        html = r.json()["html_body"]
        self.assertIn("{{code}}", html)
        self.assertIn("10% OFF", html)  # discount comes from the coupon, not the model
        self.assertIn("&lt;b&gt;Hi&lt;/b&gt;", html)  # AI text is escaped
        self.assertIn("#334B54", html)  # invalid color falls back to default
        self.assertNotIn("$", html.replace("₱", ""))  # every template slot filled

    def test_package_chat_validates_and_cleans_draft(self):
        import json
        from unittest import mock

        Category.objects.create(name="Regular")
        Package.objects.create(category="Regular", name="Solo", price=500)
        self.client.force_authenticate(self.admin)
        bad = self.client.post("/api/ai/package-chat/", {"messages": []}, format="json")
        self.assertEqual(bad.status_code, 400)

        reply = {
            "reply": "Here is an idea.",
            "package_draft": {"category": "Made Up", "name": "Barkada", "price": "1299",
                              "max_people": 6, "inclusions": ["30 soft copies"]},
        }
        msgs = [
            {"role": "user", "content": "hi"},
            {"role": "assistant", "content": "hello"},
            {"role": "user", "content": "make a barkada package"},
        ]
        with mock.patch.dict("os.environ", {"GROQ_API_KEY": "test"}), mock.patch(
            "backend.groq_client.urllib.request.urlopen", return_value=self._groq_reply(reply)
        ) as urlopen:
            r = self.client.post("/api/ai/package-chat/", {"messages": msgs}, format="json")
        self.assertEqual(r.status_code, 200)
        draft = r.json()["package_draft"]
        self.assertEqual(draft["category"], "Made Up")  # new category kept; create adds it
        self.assertTrue(draft["new_category"])
        self.assertEqual(draft["price"], 1299.0)
        sent = json.loads(urlopen.call_args[0][0].data)
        self.assertEqual([m["role"] for m in sent["messages"]], ["system", "user", "assistant", "user"])
        self.assertIn("Solo", sent["messages"][0]["content"])  # catalog context included

    def test_package_chat_sends_page_specific_data(self):
        import json
        from unittest import mock

        self.client.force_authenticate(self.admin)
        msgs = [{"role": "user", "content": "hi"}]
        for page, expect in (("coupons", "SAVE10"), ("dashboard", "redemptions_90d"), ("bogus", "Packages page")):
            with mock.patch.dict("os.environ", {"GROQ_API_KEY": "test"}), mock.patch(
                "backend.groq_client.urllib.request.urlopen",
                return_value=self._groq_reply({"reply": "ok", "package_draft": None}),
            ) as urlopen:
                r = self.client.post(
                    "/api/ai/package-chat/", {"page": page, "messages": msgs}, format="json"
                )
            self.assertEqual(r.status_code, 200, page)
            system = json.loads(urlopen.call_args[0][0].data)["messages"][0]["content"]
            self.assertIn(expect, system, page)
            self.assertIn('"occasions"', system, page)  # season ahead, for timely ideas

    def test_package_chat_staff_forbidden(self):
        self.client.force_authenticate(
            get_user_model().objects.create_user(username="ai-staff2", password="pw")
        )
        r = self.client.post(
            "/api/ai/package-chat/", {"messages": [{"role": "user", "content": "hi"}]}, format="json"
        )
        self.assertEqual(r.status_code, 403)

    def test_package_draft_category_matching_and_auto_create(self):
        from endpoints.views.ai import _clean_package_draft

        same = _clean_package_draft({"name": "X", "price": 100, "category": "regular"}, ["Regular"])
        self.assertEqual((same["category"], same["new_category"]), ("Regular", False))

        self.client.force_authenticate(self.admin)
        r = self.client.post(
            "/api/packages/",
            {"category": "Barkada", "name": "Barkada Starter", "price": 1299, "is_archived": True},
            format="json",
        )
        self.assertEqual(r.status_code, 201)
        self.assertTrue(Category.objects.filter(name="Barkada").exists())

    def test_new_category_flow_keeps_category_archived(self):
        self.client.force_authenticate(self.admin)
        r = self.client.post("/api/categories/", {"name": "Barkada", "is_archived": True}, format="json")
        self.assertEqual(r.status_code, 201)
        r = self.client.post(
            "/api/packages/",
            {"category": "Barkada", "name": "Barkada Starter", "price": 1299, "is_archived": True},
            format="json",
        )
        self.assertEqual(r.status_code, 201)
        cats = Category.objects.filter(name__iexact="Barkada")
        self.assertEqual(cats.count(), 1)
        self.assertTrue(cats.get().is_archived)  # hidden from the kiosk until restored

    def test_ai_package_create_handles_name_and_category_conflicts(self):
        Category.objects.create(name="Regular")
        Package.objects.create(category="Regular", name="Barkada Fun", price=999, is_archived=True)
        Category.objects.create(name="Old Promo", deleted_at=timezone.now())
        self.client.force_authenticate(self.admin)

        def create(**draft):
            base = {"name": "Barkada Fun", "price": 1299, "category": "Regular"}
            return self.client.post(
                "/api/ai/package-create/", {"draft": {**base, **draft}}, format="json"
            )

        dup = create(name="barkada fun")  # same name, same category, any capitals
        self.assertEqual(dup.status_code, 409)
        self.assertIn("already exists", dup.json()["detail"])

        recycled = create(category="old promo")
        self.assertEqual(recycled.status_code, 409)
        self.assertIn("Recycle Bin", recycled.json()["detail"])

        new_cat = create(category="Barkada")  # same name in another category is allowed
        self.assertEqual(new_cat.status_code, 201)
        self.assertTrue(new_cat.json()["category_created"])
        self.assertTrue(Category.objects.get(name="Barkada").is_archived)
        self.assertTrue(Package.objects.get(pk=new_cat.json()["package_id"]).is_archived)

        self.assertEqual(create(category="Barkada").status_code, 409)  # asked twice: no duplicate
        self.assertEqual(Category.objects.filter(name__iexact="barkada").count(), 1)

    def test_ai_package_create_staff_forbidden(self):
        self.client.force_authenticate(
            get_user_model().objects.create_user(username="ai-staff3", password="pw")
        )
        r = self.client.post(
            "/api/ai/package-create/", {"draft": {"name": "X", "price": 1}}, format="json"
        )
        self.assertEqual(r.status_code, 403)


class PackageMoveTests(APITestCase):
    def setUp(self):
        Category.objects.create(name="Regular")
        Category.objects.create(name="Barkada")
        self.pkg = Package.objects.create(category="Regular", name="Bliss", price=999)

    def test_staff_cannot_move_but_can_still_edit(self):
        self.client.force_authenticate(
            get_user_model().objects.create_user(username="mv-staff", password="pw")
        )
        url = f"/api/packages/{self.pkg.pk}/"
        r = self.client.patch(url, {"category": "Barkada"}, format="json")
        self.assertEqual(r.status_code, 403)
        r = self.client.patch(url, {"name": "Bliss 2", "category": "regular"}, format="json")
        self.assertEqual(r.status_code, 200)  # same category (any capitals) is not a move

    def test_admin_can_move(self):
        self.client.force_authenticate(
            get_user_model().objects.create_user(username="mv-admin", password="pw", is_staff=True)
        )
        r = self.client.patch(f"/api/packages/{self.pkg.pk}/", {"category": "Barkada"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.pkg.refresh_from_db()
        self.assertEqual(self.pkg.category, "Barkada")


class SalesSummaryTests(APITestCase):
    """Dashboard sales summary counts only BOOKED bookings in the range."""

    def setUp(self):
        self.client.force_authenticate(
            get_user_model().objects.create_user(username="sales-admin", password="pw", is_staff=True)
        )
        Category.objects.create(name="Portraits")
        solo = Package.objects.create(category="Portraits", name="Solo", price=1000)
        duo = Package.objects.create(category="Portraits", name="Duo", price=2000)
        print_addon = Addon.objects.create(name="Extra print", price=100)
        coupon = Coupon.objects.create(code="SAVE200", discount_type="fixed", discount_value=200)
        ana = Customer.objects.create(full_name="Ana", email="sales-a@x.com")
        now = timezone.now()

        Booking.objects.create(
            customer=ana, package=duo, session_date=now, session_status="BOOKED",
            total_price=1800, coupon=coupon, coupon_discount_amount=200, gcash_payment=1800,
        )
        with_addon = Booking.objects.create(
            customer=ana, package=solo, session_date=now, session_status="BOOKED",
            total_price=1200, cash_payment=1200,
        )
        BookingAddon.objects.create(
            booking=with_addon, addon=print_addon, addon_quantity=2, addon_price=100, total_addon_cost=200,
        )
        claim = Booking.objects.create(
            customer=ana, package=solo, session_date=now, session_status="BOOKED",
            total_price=100, loyalty_claim=True,
        )
        BookingAddon.objects.create(
            booking=claim, addon=print_addon, addon_quantity=1, addon_price=100, total_addon_cost=100,
        )
        # Not sales: must not count
        Booking.objects.create(customer=ana, package=duo, session_date=now, session_status="Pending", total_price=5000)
        Booking.objects.create(customer=ana, package=duo, session_date=now, session_status="Cancelled", total_price=7000)
        # Previous period (400 days ago, default window is the last 365 days)
        Booking.objects.create(
            customer=ana, package=solo, session_date=now - timedelta(days=400),
            session_status="BOOKED", total_price=1000,
        )

    def test_summary_counts_booked_only(self):
        r = self.client.get("/api/analytics/dashboard/")
        self.assertEqual(r.status_code, 200)
        s = r.json()["sales_summary"]
        self.assertEqual(s["revenue"], 3100)
        self.assertEqual(s["bookings"], 3)
        self.assertEqual(s["avg_order_value"], round(3100 / 3, 2))
        self.assertEqual(s["addon_revenue"], 300)
        self.assertEqual(s["coupon_discount"], 200)
        self.assertEqual(s["coupon_bookings"], 1)
        self.assertEqual(s["loyalty_claims"], 1)
        self.assertEqual((s["cash"], s["gcash"]), (1200, 1800))
        self.assertEqual((s["prev_revenue"], s["prev_bookings"]), (1000, 1))
        self.assertEqual((s["pending_revenue"], s["pending_bookings"]), (5000, 1))
        self.assertEqual(
            s["packages"],
            [
                {"name": "Duo", "category": "Portraits", "bookings": 1, "revenue": 1800},
                {"name": "Solo", "category": "Portraits", "bookings": 2, "revenue": 1300},
            ],
        )


class RiskOverviewRangeTests(APITestCase):
    """Dashboard risk overview follows the selected date range."""

    def setUp(self):
        from unittest import mock

        # The test DB rolls back between tests but Django's cache does not.
        cache.clear()
        self.addCleanup(cache.clear)
        self.client.force_authenticate(
            get_user_model().objects.create_user(username="risk-admin", password="pw", is_staff=True)
        )
        Category.objects.create(name="Portraits")
        solo = Package.objects.create(category="Portraits", name="Solo", price=1000)
        now = timezone.now()
        self.now = now
        # Ana: two bookings 200 and 30 days ago (a repeat within 366 days)
        ana = Customer.objects.create(full_name="Ana", email="risk-a@x.com")
        for days in (200, 30):
            Booking.objects.create(customer=ana, package=solo, session_date=now - timedelta(days=days),
                                   session_status="BOOKED", total_price=1000)
        # Ben: one booking 30 days ago
        ben = Customer.objects.create(full_name="Ben", email="risk-b@x.com")
        Booking.objects.create(customer=ben, package=solo, session_date=now - timedelta(days=30),
                               session_status="BOOKED", total_price=1000)
        # Cy: only an old booking, outside the default last-12-months window
        cy = Customer.objects.create(full_name="Cy", email="risk-c@x.com")
        Booking.objects.create(customer=cy, package=solo, session_date=now - timedelta(days=500),
                               session_status="BOOKED", total_price=1000)
        # Stand-in model: 2+ bookings up to the cutoff -> likely, otherwise unlikely
        fake = lambda rows: [
            {"band": None if r is None else ("likely" if r[1] >= 2 else "unlikely")} for r in rows
        ]
        patcher = mock.patch("endpoints.views.dashboard.predict_from_features", side_effect=fake)
        patcher.start()
        self.addCleanup(patcher.stop)

    def risk(self, **params):
        r = self.client.get("/api/analytics/dashboard/", params)
        self.assertEqual(r.status_code, 200)
        return r.json()["risk_overview"]

    def test_default_range_counts_recent_customers_only(self):
        risk = self.risk()
        self.assertEqual(risk["customers"], 2)  # Ana + Ben, not Cy
        self.assertEqual((risk["likely"], risk["unlikely"]), (1, 1))
        self.assertEqual(risk["repeat_customer_rate"], 0.5)

    def test_custom_range_changes_who_is_counted(self):
        d = (self.now - timedelta(days=500)).date()
        risk = self.risk(date_from=(d - timedelta(days=3)).isoformat(), date_to=(d + timedelta(days=3)).isoformat())
        self.assertEqual(risk["customers"], 1)  # only Cy
        self.assertEqual((risk["likely"], risk["unlikely"]), (0, 1))

    def test_past_range_is_judged_as_of_its_end(self):
        # Around Ana's first booking: her later booking must not count yet
        d = (self.now - timedelta(days=200)).date()
        risk = self.risk(date_from=(d - timedelta(days=3)).isoformat(), date_to=(d + timedelta(days=3)).isoformat())
        self.assertEqual(risk["customers"], 1)
        self.assertEqual((risk["likely"], risk["unlikely"]), (0, 1))
        self.assertEqual(risk["repeat_customer_rate"], 0.0)
        self.assertEqual(risk["as_of"], (d + timedelta(days=3)).isoformat())


class HiddenDevAccountTests(APITestCase):
    """Dev-mode accounts and their activity are invisible to everyone except other devs."""

    def setUp(self):
        from backend.models import StaffProfile

        user_model = get_user_model()
        self.owner = user_model.objects.create_user(username="owner", password="pw", is_superuser=True, is_staff=True)
        self.dev = user_model.objects.create_user(username="devuser", password="pw", is_staff=True)
        StaffProfile.objects.update_or_create(user=self.dev, defaults={"dev_mode": True})
        ActionLog.objects.create(action_type="customer_created", action_text="by dev", actor_user=self.dev)
        ActionLog.objects.create(action_type="customer_created", action_text="by owner", actor_user=self.owner)
        ActionLog.objects.create(action_type="customer_created", action_text="system")

    def as_user(self, user, method, url):
        self.client.force_authenticate(user)
        cache.clear()  # cached GETs are keyed by the auth header, which force_authenticate does not send
        return getattr(self.client, method)(url)

    def test_owner_cannot_see_or_touch_dev_account(self):
        names = [a["username"] for a in self.as_user(self.owner, "get", "/api/auth/staff-accounts/").json()["accounts"]]
        self.assertNotIn("devuser", names)
        self.assertEqual(self.as_user(self.owner, "delete", f"/api/auth/staff-accounts/{self.dev.id}/").status_code, 404)
        logs = [r["action_text"] for r in self.as_user(self.owner, "get", "/api/action-logs/").json()]
        self.assertEqual(sorted(logs), ["by owner", "system"])

    def test_dev_sees_everything(self):
        names = [a["username"] for a in self.as_user(self.dev, "get", "/api/auth/staff-accounts/").json()["accounts"]]
        self.assertIn("devuser", names)
        logs = [r["action_text"] for r in self.as_user(self.dev, "get", "/api/action-logs/").json()]
        self.assertEqual(sorted(logs), ["by dev", "by owner", "system"])


class ApiCacheVersionTests(APITestCase):
    def test_version_endpoint_returns_int(self):
        r = self.client.get("/api/cache/version/")
        self.assertEqual(r.status_code, 200)
        self.assertIsInstance(r.json()["v"], str)
        self.assertEqual(r["Cache-Control"], "no-store")

    def test_bump_increases_version(self):
        from endpoints import api_cache

        v1 = self.client.get("/api/cache/version/").json()["v"]
        api_cache.bump()
        v2 = self.client.get("/api/cache/version/").json()["v"]
        self.assertNotEqual(v2, v1)

    def test_version_hides_write_times(self):
        from endpoints import api_cache

        # Public endpoint: an opaque token, not the raw timestamp of the last write.
        r = self.client.get("/api/cache/version/")
        self.assertNotIn(str(api_cache._version), r.content.decode())


class DemoModeTests(APITestCase):
    """Demo mode: data saved while it is on is gone after turning it off; no mail goes out."""

    def setUp(self):
        import tempfile
        from pathlib import Path
        from unittest import mock
        from backend import demo_mode
        from backend.models import StaffProfile

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        patcher = mock.patch.object(demo_mode, "SNAPSHOT", Path(tmp.name) / "demo.json")
        patcher.start()
        self.addCleanup(patcher.stop)
        self.package = Package.objects.create(category="Portraits", name="Solo", price=1000)
        self.ana = Customer.objects.create(full_name="Ana", email="ana@example.com", loyalty_points=5)
        Booking.objects.create(customer=self.ana, package=self.package, session_status="BOOKED")
        self.dev = get_user_model().objects.create_user(username="dev", password="pw")
        StaffProfile.objects.update_or_create(user=self.dev, defaults={"dev_mode": True})

    def switch(self, on):
        return self.client.post("/api/demo-mode/", {"on": on}, format="json")

    def test_any_staff_can_switch_but_not_the_anonymous_kiosk(self):
        self.assertIn(self.switch(True).status_code, (401, 403))
        staff = get_user_model().objects.create_user(username="staff", password="pw")
        self.client.force_authenticate(staff)
        self.assertTrue(self.switch(True).json()["on"])
        self.assertFalse(self.switch(False).json()["on"])

    def test_off_restores_data_from_when_it_was_turned_on(self):
        from django.core.mail import EmailMessage
        from django.test import override_settings

        self.client.force_authenticate(self.dev)
        self.assertTrue(self.switch(True).json()["on"])
        # The demo: a kiosk booking for a new customer, Ana spends points, Ana's booking is deleted.
        ben = Customer.objects.create(full_name="Ben", email="ben@example.com")
        Booking.objects.create(customer=ben, package=self.package, session_status="Pending")
        Customer.objects.filter(pk=self.ana.pk).update(loyalty_points=0)
        Booking.objects.filter(customer=self.ana).delete()
        with override_settings(
            EMAIL_BACKEND="backend.demo_mode.DemoSafeEmailBackend",
            DEMO_REAL_EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
        ):
            self.assertEqual(EmailMessage("Hi", "x", to=["ben@example.com"]).send(), 1)
            self.assertEqual(len(mail.outbox), 0)

            self.assertFalse(self.switch(False).json()["on"])
            EmailMessage("Hi", "x", to=["ana@example.com"]).send()
            self.assertEqual(len(mail.outbox), 1)  # off again: mail is sent

        self.assertEqual(list(Customer.objects.values_list("full_name", flat=True)), ["Ana"])
        self.assertEqual(Customer.objects.get().pk, self.ana.pk)
        self.assertEqual(Customer.objects.get().loyalty_points, 5)
        self.assertEqual(list(Booking.objects.values_list("customer__full_name", "session_status")), [("Ana", "BOOKED")])
        # New rows after the restore get fresh ids, not ones clashing with restored rows.
        self.assertGreater(Customer.objects.create(full_name="Cy").pk, self.ana.pk)



class DemoDbSwitchTests(APITestCase):
    """POST /api/demo-db/ hands back a token for the database now in use."""

    def setUp(self):
        from backend.models import StaffProfile

        self.dev = get_user_model().objects.create_user(username="dev", password="pw")
        StaffProfile.objects.update_or_create(user=self.dev, defaults={"dev_mode": True})

    def test_non_dev_is_refused(self):
        self.client.force_authenticate(get_user_model().objects.create_user(username="staff", password="pw"))
        self.assertEqual(self.client.post("/api/demo-db/", {"on": True}, format="json").status_code, 403)

    def test_same_state_is_a_no_op(self):
        self.client.force_authenticate(self.dev)
        response = self.client.post("/api/demo-db/", {"on": False}, format="json")
        self.assertEqual(response.json(), {"on": False, "restarting": False})


class AiCalendarTests(APITestCase):
    """AI ideas get the studio's own day (Manila), not the server's UTC day."""

    def test_manila_day_and_days_left(self):
        from unittest import mock

        from endpoints.views.ai import _calendar_context

        # 2026-12-09 20:00 UTC is already Dec 10 in Manila.
        with mock.patch("django.utils.timezone.now", return_value=datetime(2026, 12, 9, 20, tzinfo=dt_timezone.utc)):
            cal = _calendar_context()
        self.assertEqual(cal["today"], "2026-12-10")
        self.assertEqual(cal["days_left_this_month"], 22)
        self.assertEqual(cal["next_months"], ["January 2027", "February 2027"])

    def test_past_dates_are_found(self):
        from datetime import date

        from endpoints.views.ai import _past_dates

        today = date(2026, 12, 10)
        self.assertEqual(
            _past_dates("Push ads Dec 1‑10, then December 3rd; 2026-12-05 and Nov 20, 2026.", today),
            ["Dec 1", "December 3rd", "2026-12-05", "Nov 20, 2026"],
        )
        self.assertEqual(_past_dates("Launch Dec 10-20, Dec 15, Jan 5, Feb 30, 2027-01-02.", today), [])

    def test_past_dated_answer_is_asked_again(self):
        from unittest import mock

        from endpoints.views.ai import _chat_json_no_past_dates

        old = {"reply": "Run ads Dec 1-10."}
        new = {"reply": "Run ads Dec 12-20."}
        with mock.patch("endpoints.views.ai.chat_json", side_effect=[old, new]) as chat, \
                mock.patch("django.utils.timezone.now", return_value=datetime(2026, 12, 10, 2, tzinfo=dt_timezone.utc)):
            result = _chat_json_no_past_dates("sys", "ideas?", check=lambda r: r["reply"])
        self.assertEqual(result, new)
        self.assertIn("Dec 1", chat.call_args_list[1].args[1])


class CouponValidateNewCustomerTests(APITestCase):
    """The kiosk can check a code before a new customer's record exists."""

    def test_code_checks_without_customer(self):
        Coupon.objects.create(code="NEW50", discount_type="fixed", discount_value=50)
        response = self.client.post("/api/coupons/validate/", {"code": "new50", "subtotal": 899}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["valid"], True)
        self.assertEqual(response.json()["discount_amount"], 50)
        bad = self.client.post("/api/coupons/validate/", {"code": "NOPE", "subtotal": 899}, format="json")
        self.assertEqual(bad.json()["valid"], False)
