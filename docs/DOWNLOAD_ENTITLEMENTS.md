# Download access

A buyer may download for **365 days (8,760 hours) from the confirmed payment**.

- Created only when an unpaid order becomes paid. Times are stored as `TIMESTAMPTZ` (UTC).
- `DOWNLOAD_ACCESS_DAYS` can lengthen it (365 to 3650). It cannot shorten it. A change affects new purchases only.
- Repeated payment messages do not create or extend access.
- Each product also has a download **limit** (default 5 per purchase; a seller can set it).

## Checked by the server at every download
Signed-in buyer owns the access and the order; order is paid; a successful payment exists; the
order item matches the product and the file; no refund or dispute hold; not revoked; not expired;
limit not reached; file approved (or an earlier approved version the buyer bought).

The link then works for 60 seconds (never more than 5 minutes). A link already issued stays usable
until it ends, even if a refund arrives in those seconds. Nobody gets a permanent storage address.

## Effect of refunds and disputes
| Event | Access |
|---|---|
| Refund pending or processing | On hold |
| Refund failed | Restored |
| Refund processed, **full or partial** | Revoked |
| Dispute opened | On hold |
| Dispute closed, merchant accepted (chargeback) | Revoked |
| Dispute closed any other way | Stays on hold until a person releases it |

Release a hold after checking the dispute in Paystack (database SQL editor):

    UPDATE orders SET disputed_at = NULL, refund_pending = false
    WHERE id = 'ORDER-ID' AND status IN ('paid','fulfilled');

## Purchases made before 0.7.0
Migration 008 extends existing access to 365 days from payment, only where the order is paid,
has a confirmed successful payment and is not revoked. It creates no new access. Refunded or
charged-back orders are revoked.
