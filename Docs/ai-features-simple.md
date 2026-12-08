# How the AI Features Work: Simple Guide

Snaplytics uses AI for three things:

1. **Renewal prediction:** guessing how likely each customer is to book again
   within a year.
2. **Package recommendation:** choosing three packages to show each customer.
3. **Staff assistant (LLM):** writing suggestions, answers and drafts for
   staff.

The first two learn only from the studio's past bookings. No AI feature sees
names, phone numbers or email addresses. They help staff decide what to do
first; they do not make decisions on their own.

A full version with every formula and setting is in
[ai-features-technical.md](ai-features-technical.md).

---

## 1. Renewal prediction

### What it does

For every customer, the system shows a percentage: the chance that they book
another photo session within the next 12 months. It also puts each customer
in one of two groups:

- **Likely to renew:** the top 15% of customers.
- **At risk of not renewing:** everyone else.

Staff use this to decide who to contact first, for example who should get a
"we miss you" coupon.

### What it looks at

The system looks at each customer's booking history:

- how many sessions they have booked in total;
- how many they booked in the past year;
- whether they have ever come back within a year before;
- how long ago their last session was;
- how much they usually spend;
- what their last package was for, such as Christmas or Graduation.

It also combines bookings, past returns and spend into one simple "booking strength"
score, so even customers with little history get a steady summary.

### How it learns

The system looks back at past customers month by month. For each month, it
writes down what each customer's history looked like then, and whether they
really came back within the next year. From thousands of these examples, it
learns which patterns usually lead to a return visit.

It learns in two steps:

1. A simple formula makes a first guess.
2. A second method, called **XGBoost**, adds many small corrections to that
   guess.

The model must also follow common sense: more bookings can never lower the
chance, and a longer time since the last visit can never raise it.

### How well it works

The model was tested fairly: it only learned from the past and was then
checked against what customers really did later.

- Of the customers the model ranks in its top 10%, **about 1 in 4** came back.
  Across all customers, only **about 1 in 9** came back. So the top of the
  list is **about twice as likely** to return.
- It ranks customers better than chance, but not perfectly.

### Example

- **Customer A** booked twice this year, the last time two months ago. Chance:
  **about 24%**. Group: **Likely to renew**.
- **Customer B** booked once, ten months ago. Chance: **about 8%**. Group:
  **At risk**. A good customer to send a coupon to.

---

## 2. Package recommendation

### What it does

On the kiosk and in the staff app, each customer sees **three package cards**.
Each card shows a package, suggested add-ons, the price and a short reason.

### How the three cards are chosen

The system fills the cards in this order:

1. **Your favourites ("Booking Loyalty").** Packages the customer booked
   before.
2. **"Customers like you" ("Similar Customers").** Packages that customers
   with similar choices booked. A model called **SVD++** finds these.
3. **Best sellers ("Popular Choice").** The packages most customers book.
   New customers see these.

Add-ons are the ones the customer usually picks with that package, or the
ones most customers pick with it.

### How "customers like you" works

SVD++ looks at who booked which packages and add-ons. It finds hidden taste
patterns by itself, such as "people who pick this package often add that
backdrop". It then suggests packages that match the customer's taste but that
they have not tried yet.

### How well it works

The test checked whether the package a customer really booked was one of the
three cards.

- It was, **about 4 times out of 5**.
- The first card alone was right **about half** the time.

Most customers book one of three popular packages (Delight, Allure and
Ecstasy), so best sellers are already a very good guess. SVD++ should become
more useful as more customers come back and build up history.

---

## 3. Staff assistant (LLM)

### What it does

Snaplytics uses a large language model (LLM), a type of AI that reads and
writes text, to help Admin and Owner accounts:

- **Dashboard insights:** up to five tips based on the studio's numbers, such
  as which packages to promote before an upcoming holiday.
- **Ask AI chat:** answers questions about the business, packages, customers
  and coupons.
- **Coupon emails:** writes a themed coupon email. The real coupon code is
  added by the system, not by the AI.
- **Package ideas:** suggests a new package with a name, price, inclusions and
  add-ons.
- **Occasion tags:** labels each package as Christmas, Graduation, Birthday
  and so on. Staff can change the label and lock it.

### How data reaches the LLM

1. A staff member clicks a button or asks a question.
2. The Snaplytics server, not the staff app, collects only the numbers that
   task needs, such as monthly bookings, package prices or coupon terms. It
   leaves out names, phone numbers and emails.
3. The server sends the LLM two things: instructions (what its job is, the
   rules to follow, and how to format the answer) and the data. The connection
   is encrypted.
4. The LLM writes an answer. The server checks it and removes anything
   unsafe.
5. Staff see the answer and decide whether to use it.

The LLM does not remember anything between requests, and it is not trained
on the studio's data.

### Keeping it safe

- The LLM only gets totals and package details, never customer names, phone
  numbers or emails.
- Nothing it writes is used straight away. Staff check every email and
  package before it is sent or created.
- If the LLM is not working, staff see a message and can do the task by hand.
  Renewal prediction and recommendations keep working.

---

## 4. Good to know

- **Most customers have booked only once.** This gives the AI little history
  to learn from, so its guesses are helpful but not exact.
- **Use it as a priority list.** It shows who to contact first and which
  packages to show first. It should not decide alone what any customer gets.
- **It is updated by hand.** After new bookings are added, staff retrain the
  models, for example once a month. Each customer's facts update live in the
  meantime.
- **If something goes wrong, nothing breaks.** If the recommendation model is
  missing, best sellers are shown. If the renewal model is missing, the
  percentage shows "—" instead of a wrong guess.

## Summary

| | Renewal prediction | Package recommendation | Staff assistant |
|---|---|---|---|
| Question | Will this customer come back within a year? | Which three packages should we show? | What should the studio do next, and can you draft it? |
| Looks at | Number of bookings, recent bookings, past returns, time since last visit, spend, occasion | Which packages and add-ons customers booked | Studio totals, prices, coupon terms, package details |
| Method | Simple formula + XGBoost corrections | Favourites, then SVD++, then best sellers | LLM |
| Result | Top 10% come back about twice as often as average | Right package on a card about 4 in 5 times | Drafts and tips that staff review |
| Used for | Choosing who to contact or send a coupon first | Helping customers choose quickly | Saving staff time on writing and planning |
