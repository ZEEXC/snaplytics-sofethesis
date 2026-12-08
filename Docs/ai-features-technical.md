# How the AI Features Work: Full Technical Description

Snaplytics has two machine-learning features:

1. **Renewal prediction:** the chance that a customer books another session
   within the next 365 days.
2. **Package recommendation:** the three package cards shown to a customer on
   the kiosk and in the staff app.

Both learn only from the studio's own booking history. Neither sees names,
contact details or any other personal information.

It also uses a large language model (LLM) for staff assistant features:
dashboard insights, the Ask AI chat, coupon email drafts, package drafts and
occasion tagging (section 4).

This document describes every input, formula, parameter, training step, test
and result of the two models, and how the LLM features work. A shorter version without formulas is in
[ai-features-simple.md](ai-features-simple.md).

---

## 1. The data

### 1.1 Which bookings count

| Status | Renewal prediction | Package recommendation |
|---|---|---|
| Booked | Counts | Counts |
| Ongoing | Does not count (still in progress) | Counts |
| Pending | Does not count | Does not count |
| Cancelled | Does not count | Does not count |
| Paid with loyalty points | Counts | Does not count (chosen for the points, not as a normal purchase) |

A booking's date is its session date. If the session date is missing, the
date the booking was created is used.

Renewal training uses every customer's bookings, including customers later
moved to Internal Records, because those bookings really happened. Predictions
are shown only for customers who have not been deleted.

### 1.2 Data used for the current models

| | Renewal model | Recommendation model |
|---|---|---|
| Trained on | 20 November 2026 | 15 November 2026 |
| Accepted bookings | 2,642 | 2,640 |
| Customers | 2,179 | 2,178 (350 with two or more bookings) |
| Booking dates | 25 Feb 2024 to 18 Nov 2026 | 25 Feb 2024 to 31 Oct 2026 |
| Training rows | 19,401 snapshots (2,280 renewals) | 10,481 rating rows (6,125 booked, 4,356 not booked) |
| Current version | XGBoost with logistic-regression start, version 2 | SVD++, version 1 |

### 1.3 What the data looks like

- 1,828 of 2,179 customers (84%) have only one booking.
- Three packages make up 77% of all bookings: Delight (45%), Allure (25%) and
  Ecstasy (8%).
- 92.5% of bookings used "General" packages, 6.5% Christmas and 1.0%
  Valentine's.
- 30.1% of return visits happen 10 to 14 months after the previous booking.

These facts limit what any model can learn, and they explain most of the
results below.

---

## 2. Renewal prediction

### 2.1 The question

> What is the probability that this customer books again within the next 365
> days?

The answer is a percentage from 0% to 100%. It drives the renewal percentage
on the customer list, the two renewal groups, the risk filters, and the
choice of customers for at-risk coupons.

### 2.2 The 15 inputs

Every input is computed from the customer's accepted bookings on or before a
reference date *t*. Training uses each month-end as *t*; the live app uses
today. Training and live predictions use the same calculation. Bookings that
are identical in every detail are counted once.

Let the customer's accepted bookings up to *t* be *b₁ … bₙ*, with dates
*d₁ ≤ … ≤ dₙ* and amounts *v₁ … vₙ*.

| # | Input | Formula |
|---|---|---|
| 1 | Booking strength | See 2.3 (0 to 0.99) |
| 2 | Total bookings | *N = n* |
| 3 | Bookings in the last 365 days | *R = number of bookings with t − 365 days < dᵢ ≤ t* |
| 4 | Renewed before | *P = 1* if any two consecutive distinct booking days are 1 to 366 days apart, else *0*. Any pair counts, not only the latest two. |
| 5 | Days since last booking | *D = max(0, t − dₙ)* in days. A future booking counts as 0. |
| 6 | Log of average booking value | *L = ln(1 + V̄)*, where *V̄ = (v₁ + … + vₙ) / n* |
| 7–15 | Occasion of the last booking (9 inputs) | One input each for Graduation, Christmas, Valentine's, Birthday, Family, Couple, Maternity, Newborn and Wedding: 1 if the package of the latest booking has that tag, else 0. All nine are 0 for "General". |

A customer with no accepted bookings always gets 0% and the lowest group. The
model is not run for them.

### 2.3 Booking strength

Booking strength is a hand-made summary score. Each part is capped, so one
very active customer cannot get an extreme value:

```text
If n = 0:
  S = 0
Otherwise:
  S = 0.05
    + min(R / 8,       0.40)
    + min(N / 10,      0.25)
    + min(V̄ / 15,000,  0.15)
    + 0.15 × P
  S = min(S, 0.99)
```

| Part | Each unit adds | Reaches its cap at |
|---|---|---|
| Base | 0.05 | — |
| Bookings in the last 365 days | 0.125 per booking | 3.2 bookings (0.40) |
| Total bookings | 0.10 per booking | 2.5 bookings (0.25) |
| Average booking value | 0.0000667 per peso (₱1,500 adds 0.10) | ₱2,250 (0.15) |
| Renewed before | 0.15 | — |

Booking strength is only an input. The model decides how much weight it gets.

### 2.4 Occasion tags

Every category and package carries an occasion tag (General, Graduation,
Christmas, Valentine's, Birthday, Family, Couple, Maternity, Newborn or
Wedding).

1. When an item is added or renamed, the system guesses the tag at once from
   keywords in the name.
2. An LLM then refines the guess in the background (see 4.6).
3. A tag set by staff is locked and is never changed automatically.

Only Christmas and Valentine's have past bookings so far, so the other seven
occasion inputs are 0 for every customer and carry no weight yet. Christmas
customers came back more often: 17.8% of Christmas bookings were followed by
another booking within a year, against 14.2% for General packages.

### 2.5 The model: logistic regression, then XGBoost

The model works in two stages.

**Stage 1: logistic regression (the starting estimate).**
Each input *xⱼ* is first standardized with the mean *μⱼ* and standard
deviation *σⱼ* of the training rows:

```text
zⱼ = (xⱼ − μⱼ) / σⱼ
```

The logistic regression gives a starting log-odds *m₀*:

```text
m₀ = β₀ + β₁z₁ + β₂z₂ + … + β₁₅z₁₅
```

*β₀* is the intercept and *β₁ … β₁₅* are the learned weights. The weights are
found by minimising the log loss plus an L2 penalty:

```text
minimise   Σᵢ log loss(yᵢ, σ(m₀ᵢ))  +  (1 / 2C) × Σⱼ βⱼ²
```

with *C = 0.03*. The small *C* means a strong penalty, which keeps the weights
small and steady while data is scarce.

**Stage 2: XGBoost (the corrections).**
XGBoost starts from *m₀* instead of from zero, and adds *K = 50* small
regression trees *f₁ … f₅₀*, each scaled by the learning rate *η*:

```text
m = m₀ + η × (f₁(x) + f₂(x) + … + f₅₀(x))
```

**Final probability.**
The log-odds *m* becomes a probability with the logistic (sigmoid) function:

```text
p = σ(m) = 1 / (1 + e^(−m))
```

**How each tree is built.**
Tree *k* is fitted to correct the mistakes of everything before it. For each
training row *i*, with label *yᵢ* (1 = renewed, 0 = did not) and current
prediction *pᵢ*:

```text
gradient   gᵢ = pᵢ − yᵢ
hessian    hᵢ = pᵢ × (1 − pᵢ)
```

The tree chooses splits that maximise the gain, and gives each leaf the
weight that minimises the regularised loss:

```text
leaf weight  w = − (Σ gᵢ − α) / (Σ hᵢ + λ)        (α shrinks |Σ gᵢ| toward 0)

split gain   = ½ × [ G_L² / (H_L + λ) + G_R² / (H_R + λ) − (G_L + G_R)² / (H_L + H_R + λ) ] − γ
```

*G* and *H* are the sums of gradients and hessians on the left (L) and right
(R) side of the split. A split is kept only if its gain is positive, and each
leaf must hold a hessian sum of at least the minimum child weight.

The loss that XGBoost minimises over all trees is:

```text
Loss = Σᵢ [ −yᵢ ln(pᵢ) − (1 − yᵢ) ln(1 − pᵢ) ]  +  Σₖ [ γ × (leaves in tree k) + ½ λ Σ w² + α Σ |w| ]
```

### 2.6 Parameters of the live model

| Stage | Parameter | Value | What it does |
|---|---|---|---|
| Logistic regression | Input scaling | Standardized (mean 0, standard deviation 1) | Puts all inputs on the same scale |
| | Regularisation strength *C* | 0.03 | Small value = strong L2 penalty |
| | Maximum iterations | 2,000 | Limit for the solver |
| XGBoost | Number of trees | 50 | Number of corrections |
| | Maximum tree depth | 2 | Each tree asks at most 2 questions |
| | Learning rate *η* | 0.027 | How much each tree may change the score |
| | Row subsample | 0.96 | Share of rows each tree sees |
| | Column subsample per tree | 0.65 | Share of inputs each tree may use |
| | Minimum child weight | 100 | Each leaf must be backed by many rows |
| | L2 penalty *λ* | 4.3 | Shrinks leaf weights |
| | L1 penalty *α* | 0.5 | Pushes small leaf weights to 0 |
| | Minimum split gain *γ* | 0.5 | A split must improve the loss by this much |
| | Objective | Binary log loss | Predicts a probability |

These values came from a random search over 220 configurations. Each
configuration was chosen on the first four fair-test dates (by ROC-AUC +
PR-AUC) and checked on the last three, which the search never saw.

The comparison methods keep plain settings, so the comparison stays fair:

| Method | Settings |
|---|---|
| XGBoost alone | 150 trees, depth 2, learning rate 0.05, row subsample 0.8, minimum child weight 20, L2 penalty 10 |
| Logistic regression alone | *C = 1* |
| Random forest | Standard settings |

### 2.7 Common-sense direction rules

The XGBoost trees must follow fixed directions for five inputs:

| Input | Direction |
|---|---|
| Booking strength | Can only raise the chance |
| Total bookings | Can only raise the chance |
| Bookings in the last 365 days | Can only raise the chance |
| Renewed before | Can only raise the chance |
| Days since last booking | Can only lower the chance |
| Average booking value, occasion | Free; learned from the data |

The logistic-regression stage is not bound by these rules, so the complete
model was checked on 3,200 made-up customer profiles. An extra booking never
lowered the chance, and a longer gap since the last booking never raised it.

### 2.8 Training: monthly snapshots

The model learns from **snapshots**. A snapshot is one customer on one
month-end *t*: the 15 inputs computed from bookings up to *t*, and a label.

```text
label y = 1  if the customer has an accepted booking in (t, t + 365 days]
label y = 0  otherwise
```

Training steps:

1. List every month-end from the first booking up to 365 days before the last
   booking. Later month-ends are left out because their 365-day outcome is not
   known yet.
2. For every month-end, and every customer with at least one booking by then,
   compute the inputs and the label. Later bookings are still used: they
   decide whether earlier customers renewed.
3. Run the fair test (2.9) and report its results.
4. Fit the logistic regression on all snapshots and compute each snapshot's
   starting log-odds *m₀*.
5. Fit the 50 XGBoost trees starting from *m₀*.
6. Score every current customer with today's inputs, and set the group cut-off
   (2.11).
7. Save both stages, the cut-off and the test results. The app starts using
   them at once.

For the current model, month-ends ran from 29 February 2024 to 31 October
2025. On the training rows, the average predicted chance (11.8%) matched the
real renewal rate (11.8%).

### 2.9 The fair test (time-separated)

A model tested on the rows it learned from looks better than it is. The fair
test follows the order of time:

1. For each test month-end *T*:
   1. Take only the snapshots whose 365-day outcome had ended by *T*. These
      are the learning rows.
   2. Skip *T* if there are fewer than 100 learning rows or fewer than 20
      renewals.
   3. Train each method on the learning rows only.
   4. Score every customer at *T*.
   5. Compare the scores with what those customers really did.
2. Average every measure over all test month-ends.

There were 7 test month-ends, from 30 April 2025 to 31 October 2025. All four
methods used the same 15 inputs.

### 2.10 Results

| Measure | XGBoost + LR start (live) | XGBoost alone | Logistic regression | Random forest | Baseline |
|---|---|---|---|---|---|
| ROC-AUC | **0.607** | 0.581 | 0.593 | 0.570 | 0.500 (random) |
| PR-AUC | **0.188** | 0.147 | 0.187 | 0.137 | 0.107 (random) |
| Top 10% who renewed | **22.7%** | 17.2% | 21.9% | 16.1% | 10.7% (average) |
| Accuracy | 85.5% | 72.6% | 84.5% | 85.9% | 89.3% (always "no") |
| Precision | **25.1%** | 17.9% | 23.5% | 13.3% | — |
| Recall | 18.6% | 31.7% | 19.5% | 6.5% | — |
| MCC | **0.137** | 0.085 | 0.128 | 0.023 | 0 |

- On the first test date, with only 323 learning rows, the live model reached
  ROC-AUC 0.613, while XGBoost alone gave every customer the same score
  (0.500). The logistic-regression start matters most while data is scarce.
- On the last test date, with 3,874 learning rows, both reached about 0.63,
  and 25.6% of the live model's top 10% renewed.
- The live model's top 10% renew about 2.1 times as often as the average
  customer (22.7% ÷ 10.7%).
- Its accuracy is below simply saying "no renewal" for everyone, because
  renewals are rare. The model is built to rank customers, not to give a
  yes/no answer.

### 2.11 Renewal groups

The cut-off is set at training time by rank among today's customers who have
bookings:

```text
cut-off = the predicted chance at the 85th percentile
likely    if p ≥ cut-off   (about the top 15%)
unlikely  if p < cut-off   (about the other 85%)
```

| Group | Text shown | Chance (current model) |
|---|---|---|
| Likely | Likely to renew | 13.3% or more |
| Unlikely | At risk of not renewing | Below 13.3% |

Customers with the same booking facts get the same chance, so the group sizes
are close to 15% and 85% but not exact. At training time, 327 customers were
in the Likely group. Even in that group, most customers do not book again
within a year: the groups compare customers with each other.

### 2.12 Worked examples

Two made-up customers scored by the real model on 20 November 2026. Both
booked General packages.

**Customer A:** two bookings in the past year, the latest 60 days ago, the two
sessions within a year of each other, ₱700 average.

```text
S = 0.05 + min(2/8, 0.40) + min(2/10, 0.25) + min(700/15,000, 0.15) + 0.15
  = 0.05 + 0.25 + 0.20 + 0.05 + 0.15
  = 0.70
p ≈ 24%   →  Likely
```

**Customer B:** one booking 300 days ago, ₱299.

```text
S = 0.05 + min(1/8, 0.40) + min(1/10, 0.25) + min(299/15,000, 0.15) + 0
  = 0.05 + 0.125 + 0.10 + 0.02
  = 0.29
p ≈ 8%    →  Unlikely (a good win-back coupon candidate)
```

If Customer B's booking had been a Christmas package, *p* would be about 16%,
enough for the Likely group.

### 2.13 Inputs tested and not used

| Input | Why it was dropped |
|---|---|
| Month of the last booking | Lowered the fair-test ROC-AUC (to 0.537 with XGBoost alone) |
| A rise near the one-year mark for days since last booking | Cannot be tested yet: the learning rows never reach the one-year mark. Re-test once the data spans three or more years. |
| Seasonality, package type, add-on spend, customer tenure, booking gaps | Did not help or made results worse |
| Acquisition source | Empty for every customer since the November 2026 import |

### 2.14 When the model is unavailable

There is no fallback model. If any part of the model cannot be loaded:

- the renewal percentage shows "—";
- the renewal panel shows "Renewal prediction unavailable";
- the renewal risk filters match nobody;
- the at-risk coupon step stops with an error.

---

## 3. Package recommendation

### 3.1 The question

> Which three packages should this customer see first?

Each card shows one package, suggested add-ons, the total price and a reason.

### 3.2 How the three cards are filled

The cards are filled in this order until there are three:

| Order | Source | Who gets it | Label | Score shown |
|---|---|---|---|---|
| 1 | The customer's own most-booked packages | Returning customers | Booking Loyalty | Share of the customer's bookings: *bookings of this package ÷ customer's total bookings* |
| 2 | SVD++ (packages the customer has not booked) | Returning customers the model has seen | Similar Customers | Predicted match, 0 to 1 |
| 3 | Best sellers across all customers | Anyone with empty cards | Popular Choice | Booking count |

- A customer with one past package gets one Booking Loyalty card and two cards
  from SVD++ or the best sellers.
- A new customer, or a customer whose first booking came after the last
  training, gets three best-seller cards. Today these are Delight, Allure and
  Ecstasy.
- None of the scores is a probability that the customer will book the
  package.

### 3.3 Add-ons

- **Booking Loyalty card:** the two add-ons the customer most often took with
  that package.
- **Any other card, or a Booking Loyalty card with no add-on history:** the
  add-ons most often booked with that package by all customers (up to two for
  a customer, up to four on the general best-seller list).

The model does not choose add-ons.

### 3.4 The SVD++ model

SVD++ is a collaborative-filtering model. It places customers and items
(packages and add-ons) on 50 hidden "taste" dimensions, and scores a package
by how close it is to the customer's tastes. Nobody defines the dimensions;
the model finds them in the data.

**Training rows.** One row per customer and item, with a rating *r*:

| Row | Rating *r* |
|---|---|
| A package the customer booked | 1 |
| An add-on the customer booked | 1 |
| Two packages the customer never booked, picked at random (fixed random seed 42) | 0 |

A pair is written once, however often it was booked. Add-ons are included so
that customers with the same add-on choices count as similar, but only
packages are ranked.

**Prediction formula.** For customer *u* and item *i*:

```text
r̂ᵤᵢ = μ + bᵤ + bᵢ + qᵢᵀ ( pᵤ + |N(u)|^(−½) × Σ_{j ∈ N(u)} yⱼ )
```

| Symbol | Meaning |
|---|---|
| *μ* | Average rating over all training rows |
| *bᵤ* | Customer bias: how much this customer's ratings sit above or below *μ* |
| *bᵢ* | Item bias: how much this item's ratings sit above or below *μ* (popular packages get a higher bias) |
| *qᵢ* | Item's position on the 50 taste dimensions |
| *pᵤ* | Customer's own position on the 50 taste dimensions |
| *N(u)* | All items the customer has a row for |
| *yⱼ* | Implicit-feedback vector of item *j*: what simply having a row for *j* says about taste |
| *\|N(u)\|^(−½)* | Scales the implicit part so customers with many rows are not over-weighted |

The prediction is clipped to the rating range [0, 1].

**What is learned.** The model minimises the squared error plus an L2
penalty over all training rows:

```text
minimise  Σ (rᵤᵢ − r̂ᵤᵢ)²  +  λ ( bᵤ² + bᵢ² + ‖qᵢ‖² + ‖pᵤ‖² + Σ ‖yⱼ‖² )
```

It uses stochastic gradient descent. For each row, with error
*eᵤᵢ = rᵤᵢ − r̂ᵤᵢ* and learning rate *γ*:

```text
bᵤ ← bᵤ + γ ( eᵤᵢ − λ bᵤ )
bᵢ ← bᵢ + γ ( eᵤᵢ − λ bᵢ )
pᵤ ← pᵤ + γ ( eᵤᵢ qᵢ − λ pᵤ )
qᵢ ← qᵢ + γ ( eᵤᵢ (pᵤ + |N(u)|^(−½) Σ yⱼ) − λ qᵢ )
yⱼ ← yⱼ + γ ( eᵤᵢ |N(u)|^(−½) qᵢ − λ yⱼ )      for every j in N(u)
```

### 3.5 SVD++ parameters

| Parameter | Value |
|---|---|
| Taste dimensions (factors) | 50 |
| Passes over the data (epochs) | 20 |
| Learning rate *γ* | 0.007 (library default) |
| L2 penalty *λ* | 0.02 (library default) |
| Starting positions | Random, normal distribution, mean 0, standard deviation 0.1 (library default) |
| Rating range | 0 to 1 |
| Negative rows per customer | 2 |
| Random seed | 42 |

The model sees only who booked what. It does not see prices, dates, seasons
or customer details. It can score only customers and packages it saw in
training.

### 3.6 Choosing the three cards, step by step

*Input:* one customer. *Output:* three cards.

1. **Own favourites.**
   1. Count the customer's accepted bookings per package.
   2. Sort from most to least booked.
   3. Put up to three on cards (Booking Loyalty).
   4. Give each card the customer's two most frequent add-ons for it.
2. **Similar customers.** If cards are empty and the model knows the customer:
   1. Compute *r̂ᵤᵢ* for every package on sale that is not already on a card.
   2. Fill the empty cards with the highest scores (Similar Customers).
3. **Best sellers.** If cards are still empty:
   1. Count all accepted bookings per package on sale.
   2. Fill the empty cards from most to least booked, skipping packages
      already shown (Popular Choice).
4. Give every card without add-ons the add-ons most often booked with that
   package by all customers.
5. Add the total price and the reason to each card.

### 3.7 The fair test (time-separated)

1. Pick 6 test dates, one every two months, from 1 June 2025 to 1 April 2026.
2. For each test date:
   1. The learning bookings are the bookings before the date.
   2. Train SVD++ on the learning bookings only.
   3. Take every later booking by a customer who already had a learning
      booking (113 to 215 test bookings per date).
   4. Choose three cards using only the learning bookings, and check whether
      the package really booked is one of them.
3. Average the results over the 6 dates.

### 3.8 Measures

```text
Hit Rate@3        = test bookings whose package was in the 3 cards / all test bookings
First card right  = test bookings whose package was the first card / all test bookings
Random baseline   = 3 / number of active packages = 3 / 25 = 12%
```

The earlier offline evaluation also used NDCG@K (how high the booked package
appears) and catalog coverage (how much of the catalog is ever recommended).
Those older results come from data before the November 2026 import and do not
describe the current rule.

### 3.9 Results

**Returning customers** (6 test dates):

| Rule | Hit Rate@3 |
|---|---|
| Own history, then SVD++ (live rule) | **79.1%** |
| SVD++ only | 77.6% |
| Own history, then best sellers (no model) | 80.3% |
| Three random packages | about 12% |

The first card of the live rule was right 50.3% of the time.

**New customers** (one-time check on the same test dates):

| Rule | Hit Rate@3 | First card right |
|---|---|---|
| Three best sellers | 80.0% | 49.6% |

The same customers can be counted at more than one test date, so this is an
average over dates, not 80% of distinct customers.

### 3.10 What the results mean

- The cards include the booked package about 4 times out of 5.
- SVD++ does not beat "own history, then best sellers" on this data. The
  difference is about 1 booking in 100.
- The reasons: 84% of customers have one booking, so there is little personal
  taste to learn; and three packages cover 77% of bookings, so best sellers
  are already a strong guess.
- SVD++ is kept because it can suggest packages a customer has not tried, and
  it should help more as more customers return.

### 3.11 Worked example

A customer booked Delight once.

| Card | Package | Reason |
|---|---|---|
| 1 | Delight | Booking Loyalty: booked before (share 1.0) |
| 2 | Allure | Similar Customers: match 0.73 |
| 3 | Ecstasy | Similar Customers: match 0.39 |

### 3.12 When the model is unavailable

No error is shown to the customer. If the SVD++ model is missing, cannot be
read, or has never seen the customer, no Similar Customers cards are made and
the empty cards are filled from the best sellers. If there are no accepted
bookings at all, active packages are shown in catalog order without a score.

---

## 4. LLM assistant features

Besides the two trained models, Snaplytics uses a large language model (LLM)
for writing and explaining. The LLM is not trained on the studio's data. Each
request sends it only the numbers or item details needed for that task, and
staff review everything it produces. Only Admin and Owner accounts can use
these features.

### 4.1 How data is sent to the LLM

The LLM is an outside service. The staff app never talks to it directly: every
request goes through the Snaplytics server, which decides exactly what leaves
the studio's system.

**The request, step by step**

1. **Staff ask.** A staff member clicks a button or sends a chat message. The
   server checks that the account is Admin or Owner and refuses anyone else.
2. **The server collects the data.** It reads the database and works out only
   the totals and details that this one task needs (see the table below). It
   leaves out names, email addresses, phone numbers, social media handles and
   consent records.
3. **The server builds a two-part message.**
   - **Instructions:** the LLM's role (for example "business advisor for a
     photo studio in the Philippines"), the rules it must follow, and the exact
     shape its reply must take.
   - **Data:** the collected numbers and details, written as structured text
     (JSON), plus the staff member's question or instruction.
4. **The message is sent.** It travels over an encrypted (HTTPS) connection.
   The server waits up to 20 seconds for an answer.
5. **The reply is checked.** The reply must come back in the requested shape.
   The server then cleans it before staff see it (see "Checking the reply").
6. **Staff review it.** The result is shown on screen. Nothing is sent to
   customers or saved as a package without a staff member confirming it. The
   only thing saved automatically is an occasion tag, and never one a staff
   member has locked.

**Settings used for every request**

| Setting | Value | Why |
|---|---|---|
| Temperature | 0.4 | Low creativity: answers stay close to the data while still reading naturally |
| Reply format | Structured text (JSON object) only | So the server can read each field reliably |
| Maximum reply length | 60 to 4,000 tokens, by feature (below) | Keeps replies short and within the service's limits |
| Waiting time | 20 seconds | A slow reply counts as a failure |
| Conversation memory | None on the LLM side | Each request carries everything the LLM needs; the LLM keeps nothing between requests |

A token is a small piece of text, about four characters of English on
average. The service allows about 8,000 tokens per request, counting both the
message and the reply. That is why each feature sends only its own data.

**Service keys and retries**

The server holds one or more access keys for the LLM service, which never
leave the server. Each request starts on the next key in turn, to spread the
use. If a key is busy or rejected, the server tries the next key:

| Problem with a key | What the server does |
|---|---|
| Too many requests or too much text in a minute | Rests the key for 60 seconds and tries the next one |
| Key rejected or account blocked | Rests the key for 1 hour and tries the next one |
| Any other failure (error, timeout, unreadable reply) | Tries the next key at once |
| Every key failed | Shows "AI unavailable"; staff can retry |

**What each feature sends**

| Feature | Data sent | Staff input sent | Reply limit |
|---|---|---|---|
| Dashboard insights | The same totals as the dashboard charts for the chosen dates; number of active coupons and coupon uses in the last 90 days; average booking value over 12 months; lowest and highest package and add-on prices; today's date, this month and the next two months, with their Philippine occasions | None | 800 tokens (up to 5 tips) |
| Ask AI chat (every topic) | The active catalog: categories, package names, prices, promo prices, maximum people, inclusions, freebies, bookings in the last 12 months and the 3 add-ons most often taken with each; add-on names, prices and 12-month quantities; archived package names; price summary; calendar as above | The last 8 chat messages, each up to 1,500 characters | 2,000 tokens |
| + Dashboard topic | Bookings and revenue per month for 12 months (the current month marked as unfinished); top 8 packages; coupon totals and discount given | | |
| + Coupons topic | Up to 40 latest coupons: code, discount type and value, maximum discount, use limits, expiry, how many were sent, used, and the discount given | | |
| + Customers topic | Number of customers; how many booked once, twice, or three or more times; how long since their last session (0–90, 91–180, 181–365, over 365 days); acquisition sources; new customers per month; up to 20 top spenders and 15 high-value customers who have not booked for over 180 days, each shown only by customer number, bookings, spend, last session date, loyalty points and source | | |
| Coupon email draft | Discount type, value, maximum discount and expiry date; the studio's reference email design and brand colours | Owner instruction, up to 500 characters; chosen layout | 4,000 tokens (1,500 for the gift-card layout) |
| Occasion tagging | The package or category name (up to 200 characters) and its details (up to 600 characters) | None | 60 tokens (one tag) |

In the Customers topic, the LLM is told to refer to customers only as
"customer #number". Staff look the number up on the Customer Data page to see
who it is.

**Rules given to the LLM in the instructions**

- Base every point on the data, and say which period each number covers.
- Do not treat the current, unfinished month as a drop in business.
- Keep discounts and minimum spends in line with real prices.
- Suggest promotions for occasions in the next one or two months, never for
  ones that have passed.
- If the data does not answer a question, say so instead of guessing.
- Never invent dates, prices, offers, coupon codes or customer names.

**Checking the reply**

| Feature | What the server checks or changes |
|---|---|
| All | The reply must be a readable structured object; otherwise the next key is tried |
| Dashboard insights | Keeps at most 5 tips, each with a title, detail and action |
| Ask AI chat | Rejects an empty answer; shortens it to 4,000 characters; shows it as plain text, never as a web page |
| Coupon email draft | Removes scripts, hidden actions and unsafe links; rejects an empty email; shortens the subject to 200 characters; the real coupon code is added only when the email is sent |
| Package draft | Drops the draft if it has no name or a price of zero or less; matches the category to an existing one or marks it as new; trims lists and text to set lengths (up to 6 freebies, 5 suggested add-ons, 500-character notes); checks for duplicate names and reused categories |
| Occasion tagging | Accepts only one of the ten known tags; anything else keeps the keyword guess |

### 4.2 Dashboard insights

The Dashboard can ask the LLM for up to five practical business suggestions.

| Sent to the LLM | Not sent |
|---|---|
| Dashboard totals for the chosen dates (bookings, revenue, top packages) | Customer names |
| Coupon totals | Phone numbers or email addresses |
| Package and add-on price ranges | Individual customer records |
| Average booking value | |
| Philippine occasions and seasons in the next three months | |

Suggestions may cover booking and revenue trends, strong or weak packages,
coupons and promotions, customer retention, upcoming occasions, and timing.

### 4.3 Ask AI chat

The staff app has a chat assistant with four topics. Each topic receives only
the data for that topic.

| Topic | What it helps with |
|---|---|
| Business | Trends, bookings, revenue, packages and next actions |
| Packages | Comparing packages, pairing add-ons, spotting weak offers, designing packages |
| Customers | Repeat rates, retention, lapsed high-value customers, acquisition sources |
| Coupons | Coupon use, new promotions, which coupons to retire or extend |

The Customers topic sees only customer numbers and totals, never names, emails
or phone numbers. Each topic keeps its own conversation until the browser
session ends. Answers are shown as plain text.

### 4.4 Coupon email drafts

Staff can ask the LLM for a themed coupon email. It receives:

- the discount type, value and maximum amount;
- the expiry date;
- an optional instruction from the owner;
- the chosen email layout.

The LLM writes the subject and the email. It leaves a placeholder where the
coupon code goes; the system inserts the real code when the email is sent, so
the LLM never invents a code. The draft keeps the studio's header, colours,
booking link, sign-off and footer. Any unsafe content, such as scripts, is
removed from the draft. Staff must review the subject and the email before
sending. No customer details are sent to the LLM.

### 4.5 Package drafts

When staff ask the assistant to design a package, it returns a draft with a
category, package name, price, maximum number of people, inclusions, freebies,
notes and suggested existing add-ons.

1. The draft is shown to staff first; nothing is created yet.
2. The system checks for duplicate package names and reused categories.
3. Staff confirm before the package is created.
4. A new package or category created this way starts archived, and staff
   restore it when it is ready to sell.

### 4.6 Occasion tagging

This is the tag used as a renewal input (2.4).

1. When a package or category is added or renamed, a keyword guess sets the
   tag at once.
2. The LLM then refines the tag in the background. It receives only the item's
   name and details, never customer records.
3. A tag chosen by staff is locked, and neither the keyword guess nor the LLM
   changes it.

### 4.7 When the LLM is unavailable

| Feature | What happens |
|---|---|
| Dashboard insights, Ask AI chat | An "AI unavailable" message is shown, and staff can retry |
| Coupon email draft | Staff write or edit the email by hand |
| Package draft | No draft is shown; staff can create the package by hand |
| Occasion tagging | The keyword guess, or the existing tag, stays |

The renewal model and the recommendation model do not use the LLM, so they
keep working.

---

## 5. How to read the measures

### 5.1 Renewal: the four outcomes

| Outcome | Meaning |
|---|---|
| True positive (TP) | Predicted renewal, customer renewed |
| False positive (FP) | Predicted renewal, customer did not renew |
| True negative (TN) | Predicted no renewal, customer did not renew |
| False negative (FN) | Predicted no renewal, customer renewed |

### 5.2 Formulas

```text
Accuracy            = (TP + TN) / (TP + FP + TN + FN)
Always-no baseline  = (TN + FP) / (TP + FP + TN + FN)
Precision           = TP / (TP + FP)
Recall              = TP / (TP + FN)
MCC                 = (TP·TN − FP·FN) / √((TP+FP)(TP+FN)(TN+FP)(TN+FN))
Top 10% renewed     = renewers among the 10% highest scores / number of customers in that 10%
Lift                = Top 10% renewed / overall renewal rate
```

| Measure | Question it answers |
|---|---|
| ROC-AUC | Pick one renewer and one non-renewer at random: how often does the renewer get the higher score? 0.5 is a coin flip, 1.0 is perfect. |
| PR-AUC | Average precision over all cut-offs. A random model scores the renewal rate (0.107). |
| Accuracy | How often the yes/no answer was right |
| Always-no baseline | The accuracy of saying "no renewal" for everyone. With rare renewals, this is high. |
| Precision | Of the customers flagged as likely, how many renewed |
| Recall | Of the customers who renewed, how many were flagged |
| MCC | A single balanced score from −1 to 1. 0 means no better than chance. |

### 5.3 Worked example of the formulas

100 scored predictions: TP = 20, FP = 25, TN = 45, FN = 10.

```text
Accuracy           = (20 + 45) / 100     = 65%
Always-no baseline = (45 + 25) / 100     = 70%
Precision          = 20 / (20 + 25)      = 44%
Recall             = 20 / (20 + 10)      = 67%
```

The model makes more total mistakes than "always no" (65% against 70%), but
it finds two thirds of the renewers, and 44% of the customers it flags renew,
against 30% of all customers. That is useful for an inexpensive reminder
list, but not for automatic decisions.

### 5.4 Recommendation example

100 test bookings: the booked package was the first card 45 times, the second
or third card 30 times, and not shown 25 times.

```text
Hit Rate@3       = (45 + 30) / 100 = 75%
First card right = 45 / 100        = 45%
Random baseline  = 3 / 25          = 12%
```

If three best sellers alone also reached 75%, the model would add nothing.

---

## 6. Summary

| | Renewal prediction | Package recommendation |
|---|---|---|
| Question | Will this customer book again within 365 days? | Which three packages should this customer see? |
| Inputs | 15: booking strength, total bookings, bookings in the last year, renewed before, days since last booking, log average value, 9 occasion flags | Which packages and add-ons each customer booked |
| Method | Logistic regression start (*C* = 0.03), then 50 XGBoost trees of depth 2 with direction rules | Own history, then SVD++ (50 factors, 20 epochs), then best sellers |
| Training rows | 19,401 monthly snapshots | 10,481 rating rows |
| Fair test | 7 month-ends, past data only | 6 dates, past data only |
| Main result | ROC-AUC 0.607; top 10% renew 2.1× the average | Booked package on a card 79.1% of the time |
| Main limit | 84% of customers have one booking | Best sellers are already a strong guess |
| Best use | Ordering a follow-up or coupon list | Helping customers choose quickly |

## 7. Keeping the models current

Neither model retrains by itself. After new bookings are added, for example
once a month or after an import, staff with server access retrain both. Each
retraining runs its fair test first, prints the results, then replaces the
live model; the app picks it up at once. Each retraining of the renewal model
also recalculates the group cut-off.

Between retrainings, each customer's inputs update live, so renewal chances,
Booking Loyalty cards and best-seller cards stay current. Only the learned
weights and the SVD++ positions wait for the next retraining. A customer whose
first booking came after the last SVD++ training gets best-seller cards until
then.

The models must not be used for automatic decisions about individual
customers. They are for putting likely customers and likely packages first.
