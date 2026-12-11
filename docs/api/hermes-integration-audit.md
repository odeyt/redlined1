# Hermes ↔ RedlineD1: Phase 0 audit

Date: 2026-12-11. Audited against `origin/main` at `8506a41` by reading the
code. Production settings (which flags are on, which keys exist) live in the
database and were **not** checked: see "Not verified" below.

Shop in scope: **D1 Imports - Location 2**, `90b72748-bf01-4456-999f-f4ba48091606`.

## 1. What API v1 does today

Every route goes through `withApi` (`lib/api/handler.ts`), in this order:
request id, key, rate limit (120/min per key), feature flag, scopes, shop, handler.

| Endpoint | Methods | Scope | Flag |
|---|---|---|---|
| `/me` | GET | any | `api_v1_documents` |
| `/customers`, `/customers/{id}` | GET, POST (list), GET (one) | `customers:read` / `customers:write` | none |
| `/vehicles`, `/vehicles/{id}` | GET, POST, PATCH | `vehicles:read` / `vehicles:write` | none |
| `/vehicles/{id}/diagnostics` | GET, POST | `diagnostics:*` | `vehicle_diagnostics` |
| `/appointments`, `/appointments/{id}` | GET, POST, PATCH | `appointments:*` | none |
| `/estimates`, `/estimates/{id}` | GET, POST, PATCH (drafts) | `estimates:read` / `estimates:write` | `api_v1_documents` |
| `/estimates/{id}/convert-to-invoice` | POST (approved only) | `estimates:write` + `invoices:write` | `api_v1_documents` |
| `/invoices`, `/invoices/{number}` | GET, POST, PATCH (drafts) | `invoices:read` / `invoices:write` | `api_v1_documents` |
| `/estimates/{id}/pdf`, `/invoices/{number}/pdf` | GET | read scope + `pdf:read` | `api_v1_documents` |

- **Auth:** `Authorization: Bearer rl_live_…`. SHA-256 at rest, shown once,
  revocable. Revoking takes effect on the next request.
- **Scopes:** deny by default, mapped to domain capabilities in
  `lib/api/scopes.ts`. No scope sends, approves, pays, voids or deletes.
- **Shop scoping:** the key is the tenant. No route reads a shop from input,
  and a test fails if one starts to. Another shop's record is a 404.
- **Closed-shop history:** a Location 2 key also *reads* the old D1 Imports
  records, because that shop was merged into it on 2026-10-17. Writes only ever
  land in Location 2. This matches what staff see.

## 2. What Hermes needs against what exists

| Need | Status |
|---|---|
| Customer search / create | Exists. Create makes a duplicate if the phone is already there. **Gap** |
| Vehicle search / create | Exists (`?search=`). Create makes a duplicate if the VIN is already there. **Gap** |
| Job card create / read | **Missing** |
| Estimate create / edit, draft | Exists |
| Invoice create / edit, draft | Exists |
| Tax 0% on a draft | **Gap.** A key cannot set tax, so a draft gets the shop's Settings rate |
| Line type (parts / labor) | **Gap.** Stored by the app, refused by the API |
| Repair order read | **Missing** |
| Invoice read | Exists, with amount paid and balance |
| Payments read | **Missing** (only netted inside an invoice) |
| `updatedSince` polling | **Not supported**, by owner decision 2026-11-25: the tables have no `updated_at`. Use date filters instead |
| Photo attachments | **Missing.** Photos stay on the VPS, as the script allows |

## 3. Script assumptions that turned out different

1. **"Estimates have no `lib/domain` module."** No longer true. They were
   ported in November (`lib/domain/estimates.ts`), and `POST/PATCH /estimates`
   already exists. Nothing to port.
2. **"403 `BOT_DRAFT_ONLY`."** The API already refuses this: a `status` in the
   body is 422, and editing anything that is not a Draft is 409 `NOT_DRAFT`.
   The v1 contract promises error codes do not change, so the existing ones stay.
3. **Duplicates.** v1 also promises behaviour does not change, so returning the
   existing record is opt-in (`?on_duplicate=return`). Hermes always sends it.
4. **`/stop` and `/resume` are already Hermes commands.** `/stop` kills running
   work, `/resume` reopens a saved chat. The D1 switch is layered on top.
5. **Hermes runs its own Telegram bot already.** A second service cannot poll
   the same bot, so the D1 part is a Hermes plugin plus a small service that
   holds the key.

## 4. Risks found, and what Phase 1 does about each

| Risk | Handling |
|---|---|
| Customer and vehicle writes have **no flag**, so switching the flag off would not stop them | A key holding `job_cards:write` is refused **every** write while `api_v1_shop_ops` is off |
| The key needs both document write scopes, which also allows **converting** an approved estimate into an invoice | Convert is refused for a key holding `job_cards:write` |
| Letting keys set tax would also change the CRM bot (owner decision Q4, 2026-11-24) | Separate scope `documents:tax`. Existing keys are unaffected |
| Repair orders and parts carry cost, labor rate and flat-rate pay | Never returned |
| A key stored where the bot's AI runs could be read by it | The key lives in a separate service the AI cannot reach into |

## 5. Flags and keys

- Flags are rows in `feature_flags`, with scope global, environment, shop, role
  or user. One shop is one row with `scope = 'shop'` and that `shop_id`.
- `lib/api/flags.ts` reads flags fresh on every request and fails closed, so a
  flag takes effect at once.
- Keys: **Settings → API Keys** (owner only, visible while `api_v1_documents`
  is on), or `scripts/api-key.ts`. Keys made in Settings reach one shop only.

## 6. Gap list for Phase 1

1. `GET/POST /job-cards`
2. `GET /repair-orders` and `GET /payments` (read only)
3. Duplicate detection on customer and vehicle create; exact `vin` / `plate` filters
4. `tax_rate` on drafts, behind `documents:tax`
5. `type` on draft lines
6. Flag `api_v1_shop_ops`, seeded off, and the two refusals in section 4
7. A "Hermes (D1)" preset in Settings → API Keys

## 7. Contradictions with a hard rule

**One needs Odey's decision: Lao in the line description (rule 5).** The rule
puts `English / Lao` in each line's description. The PDF that RedlineD1 emails
(`lib/documents/pdf.ts`) uses a font with no Lao letters and fails on any
description that has one, so those estimates could not be emailed. RedlineD1
already has a separate Lao box on each line, which shows under the English on
screen and in print. Until Odey decides, Hermes puts English in the description
and Lao in that box. Telegram shows `English / Lao` either way. It is one setting
(`LINE_STYLE`) on the server.

Two things to know:

- **Repair orders.** When staff create a job card in the app, it also opens a
  repair order and a parts quotation. The script asks Hermes for the job card
  only, so a Hermes intake is **not** in "open work" until staff open its repair
  order.
- **The VIN rule.** `CLAUDE.md` keeps VINs private to the shop. Decoding sends
  the VIN to the US government decoder (NHTSA), which the app already does.

## 8. Not verified

- Whether `api_v1_documents` is on in production, and whether its migration ran.
- Which API keys exist.
- Location 2's Settings tax rate.
