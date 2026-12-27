# Secure digital product uploads and downloads (design, not built)

## Today
`POST /api/v1/products/:id/file` trusts a storage key, hash, size and type sent by the seller. Download links are mock. Replace both before any real product.

## Storage
A private bucket with no public access, behind a small `StorageAdapter` (`createUploadUrl`, `stat`, `read`, `createDownloadUrl`, `delete`). Candidate: Cloudflare R2 through its S3-compatible API. Keys stay on the server.

## Table `product_files` (migration 006)
id, product_id, seller_id, storage_key (unique), original_name, size_bytes, mime_type, sha256, status (`pending`, `quarantined`, `clean`, `rejected`), created_at.
Add `order_items.file_id` so a buyer keeps the version they bought.

## Upload
1. `POST /products/:id/uploads` {name, size, type}: seller role and ownership checked. The server chooses the key `sellers/{sellerId}/{productId}/{uuid}` and returns an upload link valid for a few minutes.
2. The browser uploads straight to storage.
3. `POST /uploads/:fileId/complete`: the server checks the real size, reads the file to compute SHA-256, checks its first bytes match the type, and marks it `quarantined`.
4. A malware scan or a moderator marks it `clean`. Only clean files can be submitted for review.
5. Replacing a file on an approved product sends it back to review.

Limits to start: 50 MB; PDF, EPUB, DOCX, XLSX, ZIP. Pending uploads are deleted after 24 hours.

## Download
Keep the current rules (signed-in buyer, entitlement, download limit, one-time token). Redeeming returns a link valid for about 60 seconds that forces a file download. A link can be shared during that time. Refunds revoke the entitlement.

## Tests required
Other seller cannot upload; wrong size or type rejected; unscanned file cannot be submitted or downloaded; non-buyer cannot download; expired link and token fail.

## Decisions for the owner
- Create the storage account. Check its current pricing and whether it asks for a payment card.
- Scanning: an antivirus service needs a server and may cost money. Without one, a moderator checks every file.
