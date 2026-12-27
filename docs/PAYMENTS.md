# Payments (test mode only)

Live keys are refused: the app uses only keys starting with `sk_test_`. The Paystack code follows
the official documentation read on 27 December 2026 and has **not** been run against Paystack.

## Paystack set-up
1. In the Paystack dashboard, switch to **Test mode**.
2. Developers / API configuration: copy the test secret key into `PAYSTACK_SECRET_KEY`.
3. Copy the webhook signing secret (`whsec_...`) into `PAYSTACK_WEBHOOK_SECRET`.
4. Set the test webhook address to `https://YOUR-STAGING-ADDRESS/webhooks/paystack`.

## Checks on each message
1. Signature: `Paystack-Signature` (HMAC SHA512 of `t.body` with the signing secret, at most 300 s old),
   or the older `x-paystack-signature` (HMAC SHA512 of the body with the secret key).
2. The reference belongs to one payment of this provider (unique in the database).
3. Amount and currency equal the order's.
4. For success: the server also calls `GET /transaction/verify/:reference` and requires `success`
   with the same reference, amount and currency. If Paystack is unreachable, nothing is granted
   and the message is answered with an error so it is sent again.
5. Only an unpaid order can become paid. A replayed success cannot undo a refund.

A browser redirect back to the site never marks anything paid.

## Events handled
`charge.success`, `refund.pending`, `refund.processing`, `refund.needs-attention`,
`refund.processed`, `refund.failed`, `charge.dispute.create`, `charge.dispute.remind`,
`charge.dispute.resolve`. Effects on access: see DOWNLOAD_ENTITLEMENTS.md.

## Ledger
Whole minor units (pesewas, kobo, cents). Entries are only added, never changed or deleted.
A refund adds entries that take back the seller's share and the commission in proportion; parts
add up exactly. The provider's processing fee is not reversed. A refund larger than the order, or
in another currency, is not booked: downloads are held for a person to check.

## Limits to know
- The commission is booked from the order; provider settlement is not reconciled.
- The processing fee is an estimate, not the provider's figure.
- Refunds are started in the Paystack dashboard, not in this app.
- A second identical refund message without a refund reference is treated as a repeat.
- If "refund failed" arrived before "refund pending", the hold would need releasing by hand.
- Paystack's sender IP addresses are not filtered; the signature is the check.

Sources: https://paystack.com/docs/payments/webhooks/ , https://paystack.com/docs/payments/verify-payments/ ,
https://paystack.com/docs/payments/refunds/ , https://paystack.com/docs/api/dispute/
