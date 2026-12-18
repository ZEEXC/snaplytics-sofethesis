# Snaplytics Backend Requirements

## Runtime Requirements

- Python 3.12 (3.11 also works; 3.13+ is not supported because `numpy==1.26.4` has no wheels for it)
- pip (latest recommended)
- Virtual environment support (`venv`)
- PostgreSQL (if configured for production/local usage)

## Python Dependencies

Install from:

```bash
pip install -r requirements.txt
```

Core stack includes:

- Django + Django REST Framework
- `django-cors-headers`
- Data/ML libraries (`pandas`, `numpy`, `scikit-learn`, `xgboost`)
- DB driver (`psycopg2-binary`)

The default install does not include `scikit-surprise` or PySpark. Without
`scikit-surprise`, live recommendations use booking history and best sellers
only, so they do not need native C++ build tools. To train the SVD++ package
recommender and show its suggestions to returning customers, install
`requirements-ml.txt` separately.

## Setup

```bash
py -3.12 -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python manage.py migrate
python manage.py createsuperuser
python manage.py runserver
```

API default: `http://localhost:8000/api/...`

`runserver` with no address listens on `0.0.0.0:8000` so phones on the same
Wi-Fi can reach it. Set `DJANGO_RUNSERVER_ADDR` to change the default.

On Windows, use `HeigenStarter.exe` in the repository root to install
dependencies and manage the local services.

## Code layout

| Path | Contents |
| --- | --- |
| `Snaplytics/` | Settings (`settings.py`, `settings_test.py`) and root URLs |
| `backend/` | Models, signals, admin, helpers (coupons, loyalty, booking email, renewal), management commands |
| `endpoints/urls.py` | All `/api/...` routes |
| `endpoints/views/` | Views, one module per area: `customers`, `bookings`, `catalog`, `coupons`, `recommendations`, `dashboard`, `renewal`, `accounts`, `records`; shared helpers in `_common.py` and `recycle.py` |
| `endpoints/permissions.py` | `StaffOrKioskAction`: which actions work without a login |
| `endpoints/serializers.py` | Request/response serializers |
| `recommender/`, `renewal/` | Recommendation and renewal model pipelines |
| `etl/` | Booking data import jobs |
| `docs/` | Architecture, setup, feature, and generated code reference docs |

## API access

Signed-in staff (STAFF, ADMIN, OWNER) can call every endpoint; views add
their own role checks, for example ADMIN/OWNER-only restore. Without a login,
only the kiosk's actions work: reading the catalog, finding or creating a
customer, creating a `Pending` booking, recommendations, loyalty settings,
customer coupons, coupon validation, and the booking confirmation email.
Each viewset lists its anonymous actions in `kiosk_actions`.

## Tests

Run from this folder:

```bash
python manage.py test endpoints --settings=Snaplytics.settings_test
```

The test settings use an in-memory SQLite database, so tests need no Supabase
connection and send no real email.

## Management commands

| Command | Purpose |
| --- | --- |
| `create_dev_account` | Create or update an ADMIN account with `dev_mode` (see below) |
| `run_etl` | Import booking files into staging; `--merge` writes customers and bookings |
| `import_heigen_bookings` | Replace all customer data with a cleaned bookings workbook (see below) |
| `train_renewal_xgboost` | Test, train, and save the renewal model (`--dry-run` to test only) |
| `train_package_recommender` | Test, train, and save the SVD++ package recommender (`--dry-run` to test only) |
| `send_coupon_emails` | Send pending coupon emails over SMTP (`--dry-run` to preview) |
| `suggest_coupons_for_at_risk` | Send the `COUPON_AT_RISK_ID` coupon to low-renewal customers |
| `remigrate_coupons` | Unapply and re-run the coupon migrations (after deleting coupon tables) |
| `request_renewal_training` | Monthly job: create a training request or start training |
| `train_renewal_challenger` | Train a challenger renewal model |

Coupon cron setup (Supabase `pg_cron` or Task Scheduler) is described in
[docs/windows_vscode_setup_documentation.md](docs/windows_vscode_setup_documentation.md).

Create a new `OWNER` account from the repository root with:

```bash
cd Snaplytics
python manage.py createsuperuser
```

## Dev Account (CLI only)

To create or update a dev-enabled admin account:

```bash
cd Snaplytics
python manage.py create_dev_account --username zxcdev --password zxcdev
```

Behavior:
- Creates/updates an `ADMIN` user (not `OWNER`)
- Sets `StaffProfile.dev_mode=True`
- Used for elevated Internal Records actions (for example permanent delete)
- `dev_mode` is not editable from Manage accounts UI/API

## Documentation

- [docs/overall_architecture_documentation.md](docs/overall_architecture_documentation.md): components, data model, API surface, and access rules
- [docs/windows_vscode_setup_documentation.md](docs/windows_vscode_setup_documentation.md): Windows + VS Code setup and coupon cron jobs
- [docs/recommendations-and-suggestions.md](docs/recommendations-and-suggestions.md): recommendation and add-on suggestion logic
- [../Docs/renewal-model.md](../Docs/renewal-model.md): renewal predictions, training, and metrics
- Generated code reference: `file_by_file_documentation.md`,
  `method_line_by_line_documentation*.md`, and
  `function_groups_documentation.md`. Regenerate them after code changes
  (needs Node.js and `npm install` in `HeigenKiosk`; pandoc is optional and
  only needed for the `.docx` copies):

  ```bash
  cd docs
  python generate_method_docs.py
  python generate_file_by_file_docs.py
  python generate_function_groups_docs.py
  ```

## Recommendation and suggestion behavior

For the package recommendation flow, personalized booking-history ranking,
popular new-customer suggestions, add-on selection, API response fields, and
refresh behavior, see
[docs/recommendations-and-suggestions.md](docs/recommendations-and-suggestions.md).

## Renewal prediction

Renewal predictions come from one XGBoost model in `backend/ml/`. Train or
retrain it from every accepted booking in the live database (Supabase):

```bash
python manage.py train_renewal_xgboost            # test, train, and save
python manage.py train_renewal_xgboost --dry-run  # test only
```

The app reloads the model when the files change. If the model cannot be
loaded, the app shows the renewal prediction as unavailable.

## Package recommender (SVD++)

Returning customers see their own most-booked packages first. An SVD++ model
in `recommender/models/` fills the cards left empty with packages they have
not booked. It needs `requirements-ml.txt`; without it, or for a customer the
model has never seen, best sellers fill those cards.

```bash
python manage.py train_package_recommender            # test, train, and save
python manage.py train_package_recommender --dry-run  # test only
```

Retrain after importing bookings: customers who first booked after the last
training are unknown to the model.

## Replacing all booking data

`import_heigen_bookings` deletes every customer, with their bookings, add-on
rows, sent coupons, renewal profiles, and loyalty
balances, and every staging row. It then imports a cleaned workbook with the
columns Session Date, Full Name, Email, Package, Addons, Gcash, Cash, Total,
Discounts.

```bash
python backup_db.py                                             # back up first
python manage.py import_heigen_bookings FILE.xlsx               # dry run: report only
python manage.py import_heigen_bookings FILE.xlsx --apply       # delete, then import
```

The delete cannot be undone except from the backup. Imported bookings get
status `BOOKED` and earn no loyalty points. Retrain both models afterwards.

## Booking data cleanup

`clean_booking_data` finds data problems that distort renewal predictions:
identical duplicate bookings, customer records with the same name and the
same phone or email, and leftover `nan` / `pending` text.

```bash
python manage.py clean_booking_data                  # dry run: report only
python manage.py clean_booking_data --apply          # back up, then fix
python manage.py clean_booking_data --restore FILE   # undo an --apply run
```

`--apply` writes a backup to `Snaplytics/backups/` before changing anything.
The backup contains customer personal data and is git-ignored; keep it
private. Duplicate bookings are deleted only when they have no add-ons or
coupon, and loyalty points credited for them are subtracted. Merged customer
records move to Internal Records. Problems that need a person to decide, such
as prices that differ from the package price, are reported but not changed.
Retrain the renewal model afterwards with `train_renewal_xgboost`.
