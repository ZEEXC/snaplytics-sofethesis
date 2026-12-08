# Snaplytics AI: How It Works and Features

This document provides a presentation script and a feature summary for the AI
used by Snaplytics. It covers both the machine-learning models and the
generative assistant features.

## Short Presentation Script

"Snaplytics uses AI to help the studio make faster and more informed decisions.
It does not replace the staff or make decisions automatically.

The system has two main predictive features. First, it calculates how likely a
customer is to book again within a year. It looks at booking history, recent
bookings, whether the customer renewed before, days since the latest booking,
average booking value, and the occasion of the latest package.

Second, it recommends up to three packages for a customer. The kiosk first
checks the customer's own booking history, then SVD++ compares that customer's
booking pattern with the patterns of customers in the training data. If there
is no personalized match, it uses the most popular packages. The system also
suggests relevant add-ons.

Snaplytics also provides a generative AI business assistant for Admin and Owner
accounts. The assistant can explain dashboard trends, answer questions about
packages and customers, suggest coupons, draft coupon emails, classify
packages by occasion, and create package drafts for staff approval.

The predictive models do not see names or contact details. The generative AI
assistant is given aggregate or limited business data rather than a customer's
personal information. Its suggestions are clearly marked as AI-generated and
staff must review them before use.

When the models or AI service are unavailable, Snaplytics uses safe fallback
behavior. Renewal predictions may be marked unavailable, recommendations use
booking history or popular packages, and AI text features show an error or
remain unchanged."

## 1. Renewal Prediction

### Purpose

The renewal model predicts whether a customer is likely to book again within
365 days. It produces:

- a percentage or renewal rate;
- a Likely or At Risk renewal group;
- renewal filters for Customer Data;
- an at-risk customer list for coupon campaigns.

### How It Works

The live model uses two stages:

1. Logistic regression creates an initial renewal estimate.
2. XGBoost uses 50 small decision trees to correct that estimate.

This combination, called `xgboost-lr-v2`, works better with limited data than
XGBoost by itself.

The model uses 15 inputs:

| Input | Description |
|---|---|
| Booking strength | A combined score based on booking activity and renewal behavior |
| Total bookings | Number of accepted bookings |
| Bookings in the last 365 days | Recent booking activity |
| Renewed within 366 days | Whether the customer has previously renewed |
| Days since last booking | Recency of the most recent booking |
| Average booking value | Logged average amount paid |
| Occasion tags | Graduation, Christmas, Valentine's, birthday, family, couple, maternity, newborn, wedding, or general |

The model follows fixed direction rules. More bookings and a previous renewal
must increase or maintain the estimate, while longer gaps since the last
booking must decrease or maintain it.

Only bookings with a `BOOKED` status are used for renewal prediction.

### Training

The model is trained from month-end snapshots of actual customer bookings.
Each snapshot uses only information known on that date, and the outcome is
checked 365 days later. This prevents the test from seeing future data.

Run the training command from the `Snaplytics` folder:

```powershell
python manage.py train_renewal_xgboost
```

Use `--dry-run` to test the model without saving a new one:

```powershell
python manage.py train_renewal_xgboost --dry-run
```

The app reloads the saved model automatically when the model files change.

### Important Limit

The renewal model ranks customers by chance and is intended to support
follow-up decisions. It is not accurate enough for fully automatic decisions.
Even the highest renewal group contains many customers who will not book again
within the year.

## 2. Package Recommendation

### Purpose

The package recommender helps the kiosk and staff present up to three likely
package choices to each customer.

### Card Selection

The system fills the three cards in this order:

| Priority | Source | Label |
|---|---|---|
| 1 | Customer's own most-booked packages | Booking Loyalty |
| 2 | SVD++ personalized match | Similar Customers |
| 3 | Most popular accepted packages | Popular Choice |

Returning customers receive loyalty cards from their own history. SVD++ can
add other packages that similar customers booked. New customers and customers
unknown to the model receive popular-package cards.

### How SVD++ Works

SVD++ is a collaborative filtering model. It learns relationships between
customers and items from positive and negative training rows:

- A package the customer booked = 1;
- An add-on the customer booked = 1;
- Randomly selected packages the customer did not book = 0.

The model ranks packages only. It does not use customer names, phone numbers,
email addresses, prices, dates, or seasons.

### Add-On Suggestions

Add-ons are selected using booking frequency:

- a card based on customer history uses add-ons that the customer commonly
  books with that package;
- an unfamiliar or popular card uses add-ons commonly booked by all customers
  with that package.

The model does not choose add-ons.

### Training

Retrain the recommender after a major import or after new accepted booking
data has been added:

```powershell
python manage.py train_package_recommender
```

Use `--dry-run` to run the fair test without saving a new model:

```powershell
python manage.py train_package_recommender --dry-run
```

## 3. Generative AI Staff Assistant

Snaplytics provides a generative AI assistant for Admin and Owner accounts.

### Dashboard AI Insights

The Dashboard can generate up to five practical business suggestions.
Suggestions may cover:

- booking and revenue trends;
- strong or weak-selling packages;
- coupons and promotions;
- customer retention;
- upcoming Philippine occasions and seasons;
- reasonable timing and next actions.

The request combines dashboard aggregates, coupon totals, package and add-on
price ranges, average booking value, and a three-month calendar context.

### Floating Ask AI Chat

The staff interface provides an Ask AI assistant with four topics:

| Topic | Main Features |
|---|---|
| Business | Analyze trends, bookings, revenue, packages, and next actions |
| Packages | Compare packages, pair add-ons, identify weak offers, and design packages |
| Customers | Explain repeat rates, retention, lapsed high-value customers, and sources |
| Coupons | Review coupon use, suggest new promotions, and recommend retire or extend actions |

Chats are kept separately by topic and remain in session storage until the
browser session ends. Text is displayed with `textContent`; customer names,
emails, and phone numbers are not included in the Customer topic context.

### AI Coupon Email Drafts

Admin and Owner users can ask AI to create a themed coupon email from:

- discount type;
- discount value;
- maximum discount amount;
- expiry date;
- an optional owner prompt;
- one of several email layouts.

The generated body keeps the `{{code}}` placeholder instead of inventing a
real coupon code. It also keeps the Heigen brand header, color guidance,
Facebook booking link, sign-off, and footer.

Staff must review the subject and HTML before sending. Customer personal
information is not sent with coupon terms.

### AI Package Drafts

When the staff asks the assistant to create or design a package, it can return
a structured package draft containing:

- category;
- package name;
- price;
- maximum people;
- inclusions;
- freebies;
- notes;
- suggested existing add-ons.

The package is not created by the AI automatically. It is first displayed as a
draft, checked for duplicate names or recycled categories, and then created by
staff only after confirmation.

New AI-created packages and categories are archived until staff restores them.

### Occasion Tagging

New or renamed packages and categories receive an occasion tag such as
Graduation, Christmas, Valentine's, Birthday, Family, Couple, Maternity,
Newborn, Wedding, or General.

The system first uses an instant keyword guess. A background AI task may
then refine the tag. Staff can manually choose a tag and lock it so automatic
tagging never changes it.

## 4. Privacy and Safety

| Area | Privacy and Safety Rule |
|---|---|
| Renewal model | Uses only booking-derived fields, not names or contact information |
| Package recommender | Uses booking and add-on relationships, not customer identity data |
| Occasion tagging | Sends item name and optional details to the AI service, not customer records |
| Dashboard insights | Sends aggregate analytics and pricing, not customer names or contact details |
| Chat assistant | Customer chat context uses numeric IDs and aggregate statistics |
| Coupon drafts | Sends coupon terms and an owner prompt, not customer details |
| Package drafts | Staff reviews every draft before creation |
| Output rendering | Assistant text is displayed as text, not interpreted as HTML |
| AI access | Only Admin and Owner accounts can call AI features |

The coupon HTML generator removes script tags, event-handler attributes, and
JavaScript URLs before a generated email is returned.

## 5. Fallback Behavior

| Feature | If AI or ML is unavailable |
|---|---|
| Renewal prediction | The prediction is unavailable; no fallback renewal model is invented |
| Package recommendation | Loyalty history and best sellers still fill the cards |
| Generative AI chat | The request reports AI unavailable and allows retry |
| Coupon draft | The staff can write or edit HTML manually |
| Package draft | The AI draft is omitted or staff can create the package manually |
| Occasion tagging | An instant keyword guess remains, or the existing tag remains unchanged |

## 6. Feature Summary

- Predict customer renewal likelihood and divide customers into risk groups.
- Recommend up to three packages and two or more relevant add-ons.
- Train and test both predictive models using time-separated data.
- Provide dashboard AI insights based on real studio aggregates.
- Provide a four-topic staff chat assistant.
- Generate themed coupon email drafts.
- Generate reviewable package drafts.
- Automatically tag packages and categories by occasion.
- Keep personal customer information out of AI prompts whenever possible.
- Clearly mark AI features and require staff review before decisions or sending.

## 7. Short Demo Script

"The Owner opens the Dashboard and selects a date range. The AI Insights card
uses the same aggregate numbers shown in the dashboard and suggests practical
promotions or follow-up actions.

The Owner opens Ask AI and asks about the slowest month. The assistant receives
dashboard or package data for that topic and explains what the numbers suggest.

Next, the Owner creates a package draft. The assistant proposes a name, category,
price, inclusions, freebies, and add-ons. It does not create the package until
the Owner confirms.

On the Coupons page, the Owner generates an email draft. AI selects a layout,
theme, subject, and copy. The real coupon code is inserted later by the system.

In Customer Data, a renewal percentage and renewal group help staff prioritize
customers for follow-up. In the kiosk, the package cards combine customer
history, the SVD++ model, and best sellers."

## Related Documentation

- [Renewal model](renewal-model.md)
- [Package recommendation model](recommendation-model.md)
- [How renewal and recommendations work](how-renewal-and-recommendations-work.md)
