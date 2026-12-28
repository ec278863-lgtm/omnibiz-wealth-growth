# File uploads and downloads

**Manual moderator review is not antivirus scanning.** A file that passes the checks can still be harmful.

## Flow
1. Seller uploads with `PUT /api/v1/products/:id/files?name=...` (raw body, correct Content-Type). Ownership is checked before the body is read.
2. The server checks name, extension, declared type, content signature, size and archive contents, then stores it under a random key in private storage. Status: `quarantined`.
3. A moderator downloads it, then approves or rejects (`/#/moderate`). Sellers cannot review their own files.
4. Only then can the product be approved and sold.
5. A new version is quarantined while the old one stays on sale. Buyers keep the version they bought.
6. Rejecting a live or sold file blocks its downloads and suspends the product.

Events (uploaded, approved, rejected, replaced, deleted) are kept in `file_events`.

## Downloads
Signed-in buyer, paid order and entitlement, then a one-time token, then a signed link valid for 60 seconds (`SIGNED_URL_TTL_SECONDS`). Anyone holding the link can use it during that time.

## Adding malware scanning later
Implement `FileScanner` in `src/services/files/scanner.ts`. Infected files are rejected automatically.

## Moving to Cloudflare R2
Create a private bucket (keep public access off) and an API token limited to it. Set `STORAGE_PROVIDER=r2` and the four `R2_*` variables on the server only. Then test upload, download and deletion against the real bucket: this has not been done.

## Backblaze B2
Set `STORAGE_PROVIDER=b2` and the five `B2_*` variables (see ENVIRONMENT_VARIABLES.md). It uses
Backblaze's S3-compatible API with these differences from R2:
- No "do not overwrite" condition on uploads (B2 does not implement it). Keys are new random values.
- The SDK's extra checksum headers are turned off (B2 does not accept them).
- Deleting lists the file's versions and removes each, because a plain delete only hides it.

Tested with simulated replies only. Upload, download and deletion have not been run against a real
bucket. Changing `STORAGE_PROVIDER` does not move files that are already stored.

## Limits of the current checks
- PDF script detection cannot see inside compressed objects.
- Uploads are held in memory (limit 25 MB by default).
- Files are kept indefinitely once sold.
