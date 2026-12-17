# Advisor voice assistant: Phase 0 audit and build plan

Date: 2026-12-12. Audited against `origin/main` at `c84d88a` by reading the
code. Production settings (flags, saved role permissions, plans) live in the
database and were **not** checked. See "Not verified" at the end.

**Status: plan only. Nothing is built.** `CLAUDE.md` hard constraint 2 says no
voice AI or LLM calls without the owner's approval for each feature. This
document is that request. Building starts only after the owner answers the
open questions in section 9.

## Owner decisions so far

| Date | Decision | Where it applies |
|---|---|---|
| 2026-12-12 | **Hide part cost and markup from advisors.** Voice never says, shows or stores them: not in spoken or written replies, not on confirmation cards, not in parts search results. Advisors may still give a customer price for an estimate line. | Section 5A. |
| 2026-12-12 | **Where the cost rule applies.** Hidden from advisors on **estimates, invoices and reports** only. Advisors **do see prices on Parts Quotations.** | Section 5A, Q2, Q17. The screens were changed to match on branch `claude/advisor-money-gaps`. **Reversed for the screens on 2026-12-18 (next row).** |
| 2026-12-18 | **Advisors see part cost and markup on the screens again.** The estimate editor, parts search and "draft from history" show them to advisors as they do to owners and managers (`canSeePartCost` allows `advisor`). **Voice is unchanged:** it never says, shows or stores cost or markup, so voice strips cost by its own rule in `lib/ai/voice/filters.ts`, never by `canSeePartCost`. Invoices, payments, receivables, Close the Day, payroll and reports stay hidden from advisors. Technicians still never see cost. | Section 5A, Q17, G9–G10. Branch `claude/advisor-show-cost`. |

## 1. What is being asked for

A voice assistant inside redlined1.com for **service advisors** at
**D1 Imports - Location 2** (`90b72748-bf01-4456-999f-f4ba48091606`) only.
The old D1 shop (`38d55fae-…`) is closed and merged into it.

| Advisors may, by voice | Advisors may not |
|---|---|
| Intake a vehicle: job card, plus customer and vehicle, never duplicating an existing one | Create, see or hear invoices |
| Create a parts quotation (draft) | Create, see or hear payments |
| Create an estimate (draft) | Hear receivables, reports, reconciliation, expenses or pay |
| Search parts | Send, approve, convert, void or delete anything |

Not technicians, managers or other shops. This is separate from Hermes, the
owner-only Telegram bot ([hermes-runbook.md](../api/hermes-runbook.md)). Hermes
stays as it is and uses an API key. This feature uses **no API key**.

## 2. Roles today

### 2.1 Three lists decide what an advisor can do, and they disagree

| Source | Used for | Advisor: Estimates | Advisor: Parts Quotations | Advisor: Invoices / Payments |
|---|---|---|---|---|
| `lib/auth/capabilities.ts` `ADVISOR` | What a role may **do** (server and domain checks) | `estimates.manage` ✅ | `parts.read` only, no write | none ✅ |
| `services/shopSettingsService.ts` `DEFAULT_ROLE_PERMISSIONS.advisor` | Screens shown, when the shop has **no saved** permissions | **hidden** | **shown** (also Parts Ordered) | hidden ✅ |
| `lib/useShop.ts` `ADVISOR_BLOCKED` | Screens hidden **while settings load** | shown | **hidden** | hidden ✅ |
| `shop_settings.role_permissions` (database) | Screens shown, when the owner has saved them | not checked | not checked | not checked |

So whether a D1 advisor can open Estimates or Parts Quotations today depends on
what is saved in the database. The owner should check (section 9, Q14).

### 2.2 How the server knows who is asking

- `lib/serverAuth.ts` `requireShopRole` / `requireCapability`: checks a bearer
  token, then reads `shop_users` with the **service-role** client. Fine for a
  check, but it must not be the client that voice writes with.
- `lib/ai/requestGate.ts` `aiGate` and `app/api/redline-ai/route.ts`: read the
  signed-in user from the session cookie with the **anon key**, so every query
  runs under the user's own row-level security (RLS). **Voice copies this.**
- `lib/domain/context.ts`: every domain call takes a context with the actor
  type (`ai` exists), the role and the resolved capability list. A machine
  actor (`ai`) with unresolved capabilities is refused, not waved through.
- `lib/domain/audit.ts` `writeAuditEvent` → `record_audit_event`, which stamps
  `auth.uid()`. Written with the advisor's session, the audit row is under the
  advisor's name, with actor type `ai`.

### 2.3 What voice will do

Voice acts **as the signed-in advisor**, through their own session, with
their own capabilities, **and** a narrower fixed list of voice tools. A tool
runs only if it is on the voice list **and** the advisor holds its capability.
No API key, no service-role client for business data.

## 3. Where an advisor can still reach invoice or payment data today

Found by reading the code. These exist **without** voice. Voice must never
widen them, and most should be closed before voice ships (Phase 1).

| # | Where | What an advisor can do or see | File |
|---|---|---|---|
| G1 | **Database** | `invoices`, `payments` (and `parts_estimates`, `repair_orders`) are readable and writable by **any** member of the shop. Only the menus hide them. Anyone signed in can query them from the browser. | `supabase/migration_multitenant*.sql` (shop-scoped policies only; no `has_capability`) |
| G2 | Estimates → **⚡ Convert to Invoice** | Shown to every role that can open an approved estimate. Creates a real invoice from the browser. | `features/estimates/EstimatesView.tsx` (button ~L1212, `handleConvertToInvoice` L531) |
| G3 | Job card → **Close Job** | Closing drafts an invoice (`closeJob(..., { draftInvoice: true })`). No role check. | `features/job-cards/JobCardsView.tsx` ~L692, `services/jobCardService.ts` `closeJob` |
| G4 | Job card → **🧾 Invoice →** | Shown to all. Opens Invoices (blocked for advisors, so it lands on the dashboard). Confusing, not a leak. | `JobCardsView.tsx` ~L1373 |
| G5 | Job card list and detail | Invoice number, "Invoice pending", **PARTS TOTAL** in dollars. | `JobCardsView.tsx` L1191, L1258, L1304, L1306 |
| G6 | Customers → customer drawer | Last 5 invoices with **totals** and status (Paid, Sent…). Queries `invoices` directly. | `features/customers/CustomersView.tsx` L105, L541–560 |
| G7 | Vehicles → vehicle drawer | Lifecycle lists the vehicle's invoices with status. Loads **every invoice in the shop** into the browser to filter them. | `features/vehicles/VehiclesView.tsx` L666, L1204 |
| G8 | Dashboard | Revenue is hidden from advisors, but `useOperationalStats` still **fetches all invoices and payments** for every role. Visible in the browser's network tab. | `features/dashboard/shared/useOperationalStats.ts` L48–50 |
| G9 | Parts search | The server sends source cost and landed cost to every role. The main list hides it from advisors, but the **price comparison table shows Item, Shipping and Landed** to everyone. | `app/api/parts/search/route.ts`, `features/estimates/PartsSearchModal.tsx` ~L1087–1106 |
| G10 | Estimate editor | Line **cost and markup** columns are shown to anyone who can edit estimates, advisors included. Lines made from a quotation or a search carry cost as the customer price until markup is added. | `EstimatesView.tsx` L52, L303–320 |
| G11 | Parts Quotations screen | ~~Supplier unit price~~ — **not a gap**: the owner wants advisors to see quotation prices (2026-12-12). Deposits there are Q3. | `features/parts/PartsEstimatesView.tsx` |

G9 and G10 are about cost and markup on estimates. The screens hid them from
advisors on branch `claude/advisor-money-gaps` (2026-12-12); on 2026-12-18 the
owner chose to show them to advisors on the screens again, so G9 and G10 are
no longer gaps for the screens. Technicians still get prices stripped on the
server. Voice still strips them for everyone (section 5A).
| G12 | Menus while loading | `AppShell` shows any module while permissions load; `ADVISOR_BLOCKED` does not list `receivables`, `cash-day`, `expenses`, `pay`, `payroll`. A tile or saved state pointing there can render it in that window. `ReceivablesView` and `CashDayView` have no role check of their own. | `components/AppShell.tsx` L317, `lib/useShop.ts` L44 |

Already safe: dashboard money widgets are role-limited in
`lib/dashboardWidgets/registry.ts`; the vehicle drawer's Create Invoice checks
`invoices.manage`; Redline AI is owner/manager only.

## 4. Voice pipeline

```
Advisor taps 🎤 (hold or tap-to-stop, max 60 s)
  → browser MediaRecorder (webm/opus; mp4/aac on iPhone)
  → POST /api/ai/voice/transcribe          gate, quota, size/length limits
  → speech-to-text provider (lib/ai/speech/*)   audio is not stored
  → transcript shown, EDITABLE, numbered (#1, #2…)
  → POST /api/ai/voice/turn                 all transcripts of this task
  → LLM (lib/ai/text/*) with the fixed voice tools
       read tools run on the server under the advisor's session
       write tools only produce a PROPOSAL, never a save
  → confirmation card: every field, every source transcript, every warning
  → advisor taps ✅ Save (voice "yes" never saves)
  → POST /api/ai/voice/confirm {proposalId}
  → server re-checks gate + capabilities, saves through lib/domain,
    writes audit rows, returns links to the new records
```

Rules that follow from Hermes's voice testing:

- **Misheard plates and numbers.** Whisper "base" got plates and phone numbers
  wrong. So the transcript is editable before it goes to the LLM, plates and
  phones are shown large on the card, and a plate is matched by search with a
  pick-list, never trusted as typed.
- **Show every voice message.** A proposal lists each transcript it was built
  from, with its number and time. Nothing on the card may come from a message
  that is not listed.
- **Blank prices.** A price the advisor did not say stays blank, saves as 0,
  and the card and the line note say "price needed".
- **Labor is a total.** A spoken labor amount is the line total: quantity 1,
  rate = the amount. Never hours × rate.

### 4.1 Speech-to-text for Lao

Staff may speak Lao, often mixed with English part names. Lao has no spaces
between words, so accuracy is measured per **character** (CER), not per word.

| Option | Lao | Price (vendor pages, Dec 2026, re-check before choosing) | Notes |
|---|---|---|---|
| Google Cloud Speech-to-Text v2, `chirp` | `lo-LA` listed, region `asia-southeast1` (Singapore) | ~$0.016/min standard; cheaper batch | Data stays in Singapore region. Official Google language list. |
| Azure AI Speech | `lo-LA` listed for real-time, fast and batch | Not shown on the public page; use Azure's calculator | Official Microsoft language list. |
| ElevenLabs Scribe v2 | Lao listed among ~99 languages | $0.20/hour (~$0.0033/min) on the API pricing page | Vendor's own Lao accuracy figures contradict each other. |
| AssemblyAI | Has a Lao page; which model covers Lao is unclear | $0.15–0.21/hour | Check model coverage first. |
| OpenAI `gpt-4o-transcribe` / `-mini` | No published Lao figures | ~$0.006 / $0.003 per min | Zero-shot Whisper large-v3 scores ~100% CER on Lao (FLEURS), per a public model card. Test as a control only. |
| Gemini audio input (skip STT) | Not confirmed for Lao | ~25 audio tokens/s | Transcript would be model-written; still must be shown. Not first choice. |
| Self-hosted (Meta MMS, Lao-tuned Whisper) | Yes; ~21–24% CER on FLEURS in papers/model cards | Server cost only | Private, but needs a GPU and upkeep. Not for v1. |

**Recommendation:** shortlist Google `chirp`, Azure and ElevenLabs Scribe, with
`gpt-4o-transcribe` as a control. Pick by a test on real recordings (below),
not by price. Expect none to be perfect on plates and phone numbers; the card
is designed for that.

### 4.2 How to test speech-to-text first (Phase 2, before any product code)

1. **Consent.** Advisors agree to be recorded. No customer on the recording.
2. **Collect 40–60 clips** on a shop phone, in the shop, with normal noise:
   Lao only; Lao with English part names; plates read out; phone numbers
   (`020 …`); prices in kip, baht and dollars; a VIN read out; an English-only
   control.
3. **Reference text.** A Lao speaker types what was really said.
4. **Run every shortlisted vendor** with a small script outside the app
   (`scripts/voice-bakeoff/`, never deployed). Audio and results stay in a
   private folder, **never in this repository** (it is public), and are deleted
   after.
5. **Score:** CER; exact-match rate for plates, phones and numbers; part names
   recognised; seconds per clip; cost per clip.
6. **Pass bar (proposed):** CER under 25% on mixed Lao, plates/phones exact on
   at least 80% of clips. Below that, voice still works but the card asks the
   advisor to type plates and phones.

### 4.3 The LLM

- Through `lib/ai/text/` only (constraint 3). Today `TextModelProvider` has no
  tool calling. Phase 3 adds it to the interface and to the xAI adapter. A
  second vendor is one adapter file.
- Reusing Grok (already approved for translation) is the cheapest start. Data
  sent is more than translation sends: transcripts hold customer names, phones
  and plates. **VINs are never sent**: tools return only the last 6 characters
  and matching is done on the server. Needs the owner's OK (Q10).
- Short system prompt: Lao or English in, English plus Lao out, never invent a
  price, labor is a total, ask when unsure.
- At most 4 read-tool calls per turn, then a proposal or a question back.

## 5. The voice tools (fixed list, in code)

`lib/ai/voice/tools.ts`. Adding a tool is a reviewed code change. Each tool
names its capability; it is offered to the model only if the advisor holds it.
Every tool result passes a **field allowlist** before the model sees it.

| Tool | Kind | Capability | Returns / does | Never returns |
|---|---|---|---|---|
| `find_customer` | read | `customers.read` | id, name, phone | invoices, lifetime spend, balance |
| `find_vehicle` | read | `vehicles.read` | id, label, plate, owner, VIN last 6 | full VIN |
| `open_work_for_vehicle` | read | `jobs.read` | open job cards: id, status, concern | invoice no., parts total, RO totals |
| `search_parts` | read | `parts.read` | name, brand, part no., OEM numbers, fitment, condition, availability, delivery window; inventory retail price only | any provider price, shipping, tax, duty, landed cost, markup, seller, product links, inventory cost |
| `find_estimates` | read | `estimates.read` | number, status, lines (description, Lao, qty, customer price) | cost, markup, parts source, invoice link; customer price when it only equals cost (5A) |
| `propose_intake` | proposal | `customers.manage` + `vehicles.manage` + `jobs.manage` | card: existing or new customer, existing or new vehicle, concern | — |
| `propose_estimate` | proposal | `estimates.manage` | card: draft estimate lines | — |
| `propose_parts_quotation` | proposal | `parts_quotations.manage` (new) | card: draft quotation lines with the prices the advisor gives (5A) | deposit (Q3) |

**No tool** touches invoices, payments, deposits, repair orders, approvals,
sending, converting, status changes or deletes. A test asserts the list.

## 5A. Cost and markup: where they reach an advisor today, and how voice strips them

Owner decisions: 2026-12-12, advisors do not get part cost or markup; on
2026-12-18 that was narrowed to **voice only**: advisors see cost on the
screens again, but voice still never says, shows or stores it. Voice
removes them **on the server, before the LLM sees anything**. So cost never
reaches the LLM vendor, never appears in a reply or on a card, and is never
saved in a voice record. Stripping in the browser is not enough. The filters
live in one file, `lib/ai/voice/filters.ts`, and every tool result goes
through them.

| Where cost reaches an advisor today | Fields | What voice does |
|---|---|---|
| **Estimate lines.** `features/estimates/EstimatesView.tsx` shows Cost and Markup columns to anyone who can edit estimates (L52, L303–320). The same values are saved inside each line (`lib/domain/estimates.ts` `EstimateLine`). | `cost`, `markup`, and `partsSource` (`lib/parts/snapshot.ts`: `sourceItemPrice`, `sourceShippingCost`, `sourceTax`, `sourceImportDuty`, `landedCost`, `markupType`, `markupValue`) | `find_estimates` returns only description, Lao, qty and `rate` (the customer price). `propose_estimate` has **no** cost or markup field: the schema is strict, so a model reply carrying one is rejected. Voice never adds lines to a draft that already holds cost data, re-using `lineHasCostData` from `lib/domain/documentDrafts.ts`. |
| **Customer price that equals cost.** Converting a parts quotation to an estimate copies the supplier price into `cost` **and** `rate`, with markup 0 (`features/parts/PartsEstimatesView.tsx` ~L777). The parts search modal also builds lines from landed cost. Until someone adds markup, the customer price *is* the cost. | `rate` where `cost` is set and markup is 0 or blank, or `rate` = `cost` | Voice treats that price as **not set yet**. It says "price not set" and does not read out the number. |
| **Parts search.** `lib/parts/*` providers return wholesale prices only (`NormalizedPartResult` in `lib/parts/types.ts`). A search result has **no customer price**. `app/api/parts/search/route.ts` sends all of it to every role; the modal hides the main figure from advisors, but its comparison table shows Item, Shipping and Landed to everyone (G9). | `itemPrice`, `shippingCost`, `estimatedTax`, `estimatedImportDuty`, `landedCost`, `landedCostCompleteness`, plus `productUrl`, `affiliateUrl` and `sellerName`, which let anyone look the price up | Voice calls `lib/parts` directly on the server, not the HTTP route, and keeps only part identity, fitment, condition, availability and delivery window. So a parts answer has **no price**. A part from the shop's own inventory (`services/partsService.ts`) may show `retail` (the customer price), never `cost`. |
| **Parts quotations: not hidden.** The owner wants advisors to see quotation prices (2026-12-12). | `unitCost`, `totalCost`, `coreCharge` stay visible; `deposit` and per-line deposits follow Q3 | `propose_parts_quotation` takes parts, part numbers, qty, condition, unit price, vehicle and job card. Voice may read quotation prices back. **But** when a quotation is turned into an estimate, its prices become estimate *cost*, so from that point the estimate rules above apply: voice does not read them out on the estimate. |

The advisor's own words are the one place a cost can end up. If an advisor
says a supplier price aloud, it is in that transcript, which is kept for audit
(Q12), but never in a record, a card field or a reply. Phase 1 can mask such
numbers in stored transcripts if the owner wants.

**The existing screens** show cost and markup to advisors again (owner,
2026-12-18). Branch `claude/advisor-money-gaps` had hidden them; branch
`claude/advisor-show-cost` lets `canSeePartCost` allow `advisor`. So an advisor
using the estimate editor sees exactly what voice withholds. That is
deliberate: the voice rule is about what is spoken, sent to the LLM vendor and
stored in voice records, not about what the advisor may know. Because of this,
**voice must not decide by `canSeePartCost`**: its filters apply to every role.
Parts Quotations are unchanged and keep showing prices (Q17).

## 6. Write rules (same as Hermes)

1. **Search before every write.** Intake runs `find_customer` (by phone key,
   `lib/api/duplicates.ts` `phoneKey`) and `find_vehicle` (by VIN, then plate)
   before proposing anything new. A match is shown as "existing"; a new record
   is shown as "NEW". On confirm the server searches **again** and uses the
   existing record if one appeared in between.
2. **Nothing saved without a tap.** Proposals are stored server-side for 15
   minutes, tied to the advisor. Confirm saves exactly the stored proposal (with
   the advisor's edits on the card), not text sent again from the browser.
   Spoken "yes" or "ok" does nothing.
3. **Estimates are drafts.** Status `Draft` only; nothing is sent. Tax is 0 for
   D1 by the existing rule (`lib/taxRate.ts` `isTaxFreeShop`). Each line:
   English in the description, Lao in the line's Lao box (`laoDescription`),
   because the emailed PDF has no Lao font. Blank price → 0, flagged. Labor is
   a total.
4. **Parts quotations are drafts.** Status `Draft`, deposit always 0, no
   per-line deposits, no conversion to an order. No prices: supplier prices
   are cost (section 5A).
5. **No cost or markup, ever.** Not in replies, cards, proposals, tool
   results sent to the LLM, or voice records (section 5A). An estimate line
   gets only the customer price the advisor says.
6. **Audited under the advisor's name.** Every save writes `record_audit_event`
   with actor type `ai` and role `advisor`; `auth.uid()` is the advisor. The
   metadata links to the voice action row, which keeps the transcripts.
7. **Daily cap.** Per advisor and per shop, plus the monthly AI budget
   (section 7.3).
8. **One switch turns it off** (section 7.1). Manual screens never depend on
   voice; if any provider is down, the mic shows "voice unavailable" and
   nothing else changes (constraints 11, 12).

Intake parity: staff intake also opens a repair order and a parts quotation
(`services/jobCardFollowOnService.ts`). Hermes does not, so a Hermes intake is
not in "open work" until staff open its repair order. Voice should match staff
(Q8).

## 7. Flag, capabilities, quota

### 7.1 Flag

- `advisor_voice`, seeded **off** (global row, `enabled = false`).
- Live: one shop row for Location 2.
- Read **fresh on every request**, failing closed, like `lib/api/flags.ts`, not
  through the 5-minute cache in `featureFlagService`.
- Two checks in code that no flag row can loosen: the shop must be in
  `ADVISOR_VOICE_SHOP_IDS = ['90b72748-…']` and the role must be `advisor`.
  This matters because a **role** flag row beats a **shop** row in
  `evaluateFlag`; a careless `role = advisor` row would otherwise switch it on
  in every shop.
- Off switch: `UPDATE feature_flags SET enabled = false WHERE flag_key = 'advisor_voice';`
  Backstop: env `AI_SPEECH_PROVIDER=off` (needs a redeploy).
- Confirm re-checks the flag, so switching off between proposal and tap saves
  nothing.

### 7.2 Capability changes (`lib/auth/capabilities.ts`)

| New capability | Default | D1 setting | Why |
|---|---|---|---|
| `voice.use` — Use the voice assistant | nobody | grant to `advisor` in `capability_overrides` | So a shop can switch voice per role without code. |
| `parts_quotations.manage` — Create parts quotations | owner, manager | grant to `advisor` if Q2 = yes | Advisors hold only `parts.read`; `parts.manage` would also open inventory and orders. |
| `parts.cost.read` — See part cost and markup | owner, manager, advisor | advisor **added back** (owner decision 2026-12-18; it was "never advisor" on 2026-12-12). Never technician | Today `canSeePartCost` in `lib/auth/capabilities.ts`. For the screens only: voice strips cost for every role and does not read this. |

The `capabilityDefaultsMatchModules` and `capabilityDefaultsMatchSql` tests
must be updated with them, and `has_capability` in SQL if any RLS uses them.

### 7.3 Usage cap

- `lib/ai/aiQuota.ts` today: per shop, per UTC day, limit from the owner's plan
  (10 free / 200 pro), counted in `usage_records` key `ai_requests`, **fails
  open** if counting breaks.
- Change: add a usage key and an optional per-user limit, e.g.
  `checkAiQuota(shopId, { usageKey: 'ai_voice_turns', userId, perUserLimit })`.
  Existing callers unchanged.
- Voice limits (env, defaults proposed): 60 turns per advisor per day, 300 per
  shop per day. Voice **fails closed**: if usage cannot be read, the mic is off
  and the manual screens work as always.
- Spend also goes into `ai_usage_events` (feature `advisor_voice`) and counts
  against the monthly budget in `lib/ai/budget.ts`, shown in Settings → AI usage.

Rough cost: a command is ~20 s of audio plus ~3 LLM calls, about $0.01–0.02.
Three advisors × 30 commands × 26 days ≈ 2,300 commands ≈ **$25–50 a month**.
That is more than the current $20 cap, which translation shares (Q11).

## 8. Phases and files

### Phase 1: close the money gaps (no AI, worth doing anyway)

| Gap | Change | Files |
|---|---|---|
| G2 | Show Convert to Invoice only with `invoices.manage` | `features/estimates/EstimatesView.tsx` |
| G3–G5 | Hide invoice no., parts total and 🧾 Invoice without `invoices.read`; close without drafting an invoice without `invoices.manage` (per Q4) | `features/job-cards/JobCardsView.tsx` |
| G6 | Do not query or show invoices without `invoices.read` | `features/customers/CustomersView.tsx` |
| G7 | Do not fetch invoices or show the invoice step without `invoices.read` | `features/vehicles/VehiclesView.tsx` |
| G8 | Skip invoice and payment queries for non-financial roles | `features/dashboard/shared/useOperationalStats.ts` |
| G9 | Strip cost fields **on the server** unless `parts.cost.read`; gate the comparison table | `app/api/parts/search/route.ts`, `features/estimates/PartsSearchModal.tsx` |
| G9–G10 | ~~Hide cost and markup from advisors on estimates and parts search~~ (done on `claude/advisor-money-gaps`, then reversed for the screens on 2026-12-18 on `claude/advisor-show-cost`: advisors see cost again, technicians do not, voice strips it for everyone); Parts Quotations keep prices; deposits per Q3 | `EstimatesView.tsx`, `PartsSearchModal.tsx`, `app/api/parts/search/route.ts` |
| G12 | Add money modules to `ADVISOR_BLOCKED`; role checks inside Receivables and Cash Day; one source for advisor screens | `lib/useShop.ts`, `services/shopSettingsService.ts`, `features/money/*` |
| G1 | RLS on `invoices` / `payments` with `has_capability` (per Q6). Owner runs it; rollback included; tested signed in as each role | `supabase/migrations/<date>_invoice_payment_capability_rls.sql` + rollback |

### Phase 2: speech-to-text test (section 4.2)

Script and report only. Needs Q9.

### Phase 3: skeleton, transcript only

Mic → transcript on screen, behind the flag. No LLM, no writes. Lets the owner
hear how well Lao works inside the app.

- `lib/ai/speech/types.ts`, `providerFactory.ts`, `<vendor>Provider.ts`
- `lib/ai/voice/gate.ts` (fresh flag + shop + role + `voice.use` + quota)
- `app/api/ai/voice/transcribe/route.ts`
- `features/voice/VoiceButton.tsx`, `VoicePanel.tsx`; mounted in
  `components/AppShell.tsx` only when the gate says yes
- `lib/auth/capabilities.ts` (`voice.use`), `lib/ai/aiQuota.ts`
- `supabase/migrations/<date>_advisor_voice.sql`: flag row (off),
  `ai_voice_actions` table (user, shop, transcripts, proposal, outcome, record
  ids, timestamps; RLS: the advisor sees their own, owner sees all), rollback file

### Phase 4: read tools, then proposals and confirm

- `lib/ai/text/types.ts`, `xaiProvider.ts`: tool calling
- `lib/ai/voice/tools.ts`, `prompt.ts`, `proposals.ts` (zod shapes; labor,
  price, Lao and draft rules; no cost or markup fields), `execute.ts`
- `lib/ai/voice/filters.ts`: the field allowlists of section 5A
  (`toAdvisorPart`, `toAdvisorEstimateLine`; quotation lines keep prices and drop only deposits per Q3)
- `app/api/ai/voice/turn/route.ts`, `confirm/route.ts`
- `features/voice/ConfirmCard.tsx`
- `lib/domain/documentDrafts.ts`: today refuses anything but an API key. Allow
  a user-backed `ai` actor too, keeping every API rule; use the session
  number allocator (`next_document_number`), not the API one
- `lib/domain/partsQuotations.ts` (new): server-side create, Draft only,
  deposit 0, mirroring `services/partsEstimateService.ts`
- `lib/domain/customers.ts`, `vehicles.ts`: duplicate lookup shared with
  `lib/api/duplicates.ts`
- Intake follow-ons on the server if Q8 = staff parity
  (`services/jobCardFollowOnService.ts` logic into `lib/domain`)

### Phase 5: pilot

Preview with the owner and one advisor (previews use the **real database**;
delete test records). Then production, Location 2 shop row on. Runbook:
`docs/ai/advisor-voice-runbook.md`.

## 9. Open questions for the owner

1. ~~Part cost and markup.~~ **Decided 2026-12-12: hidden from advisors.**
   See section 5A.
2. ~~Parts quotations without prices.~~ **Decided 2026-12-12: advisors see
   quotation prices**, so voice quotations carry the prices the advisor gives.
   Still open: the two default module lists disagree on whether advisors get
   the Parts Quotations screen (section 2); the owner's saved list decides at
   D1.
3. **Deposits on parts quotations (still open).** May advisors see or record
   deposits? *Proposed:* no; voice never sets one and the card never shows one.
4. **Close Job drafts an invoice** (G3). Should advisors close jobs without an
   invoice, or not close jobs at all?
5. **Convert to Invoice** (G2). Remove it for advisors? *Proposed:* yes.
6. **Lock invoices and payments in the database** (G1), or hide them on screen
   only for now? The database lock is safer but touches every invoice and
   payment query, so it needs its own careful test.
7. **Expenses and own pay.** Advisors can submit expenses and see their own pay
   today (`expenses.create`, `salary.read_own`). Should those go too, or does
   "no expenses, pay" mean only other people's and the shop's?
8. **Intake.** Job card only (like Hermes), or job card + repair order + parts
   quotation (like staff)? *Proposed:* like staff.
9. **Speech test.** OK to record 40–60 advisor clips and send them to 3–4
   vendors (Google, Microsoft, ElevenLabs, OpenAI) for the test?
10. **LLM vendor and data.** Use Grok, as for translation? It would receive
    transcripts with customer names, phones and plates (never VINs).
11. **Budget.** Raise the $20/month AI cap, or give voice its own? Are 60 turns
    per advisor and 300 per shop per day right?
12. **Keeping transcripts.** *Proposed:* text kept 30 days for audit, audio
    never kept.
13. **Owner testing.** May the owner use it on previews to test, while
    production stays advisors only?
14. **Saved screen permissions.** Please run and share the result:
    `SELECT role_permissions FROM shop_settings WHERE shop_id = '90b72748-bf01-4456-999f-f4ba48091606';`
15. **Languages.** Lao and English only, or Thai too?
16. **Spoken replies.** Text replies only for v1? *Proposed:* yes; no
    text-to-speech.
17. ~~Hide cost on the existing screens too?~~ **Decided 2026-12-12: yes on
    estimates, invoices and reports; no on Parts Quotations. Changed
    2026-12-18: no, advisors see cost and markup on the screens again; only
    voice hides them. Invoices and reports stay hidden from advisors.** Original
    question: Separate from voice. Today
    advisors see cost and markup in the estimate editor, landed cost in the
    parts search comparison table, and supplier prices on Parts Quotations if
    they have that screen. *Proposed:* yes, gated on `parts.cost.read`, so the
    screens match the voice rule. Advisors would then type the customer price
    directly, and "add to estimate" from parts search would need a small
    redesign for them.

## 10. Test plan

**Unit (Vitest)**
- Gate: off when the flag is off, the shop is not Location 2, or the role is
  owner, manager or technician; off when the flag read fails.
- Tool list: exact set asserted; no invoice, payment, deposit, repair-order,
  send, approve, convert or delete tool.
- Output filter: a row holding cost, markup, deposit, invoice, paid, balance,
  `parts_total`, labor rate and a full VIN comes out without them.
- Cost filters (5A): a provider result with every price field, URL and seller
  comes out with no number at all; an estimate line with `cost`, `markup` and
  `partsSource` comes out without them; a line whose `rate` equals its `cost`
  reports "price not set"; inventory keeps `retail` and loses `cost`; a
  quotation line keeps `unitCost` (owner, 2026-12-12).
- No cost reaches the LLM: a recorded test turn's request body to the provider
  contains none of the seeded cost values.
- Proposals: a model reply with a `cost` or `markup` field is rejected; a
  spoken price on a quotation is saved on the quotation.
- Proposals: labor → qty 1 and rate = total; blank price → 0 with flag; tax 0;
  Lao only in `laoDescription`; status Draft; quotation deposit 0.
- Duplicates: phone variants (`+856 20…`, `020…`), VIN case and spaces, plate.
- No service-role import under `lib/ai/voice/` (except metering), like
  `lib/domain/__tests__/noBrowserState.test.ts`.
- Audit: each save writes a row with actor `ai`, role `advisor`.
- Quota: per-user cap, shop cap, budget cap; fails closed.

**Route**
- Transcribe: refuses over 60 s or 2 MB, wrong role, flag off.
- Confirm: refuses an expired proposal, another user's proposal, and any
  proposal after the flag is switched off.

**Playwright**
- Mic shown for an advisor at Location 2 with the flag on; not for owner,
  manager, technician, or with the flag off.
- Cancel saves nothing; saying "yes" saves nothing; tapping Save saves once.
- Phase 1: signed in as advisor, each of G2–G12 is closed; as owner, nothing
  changed.

**Manual (preview)**
- 10 scripted commands in Lao, English and mixed; check each record and its
  audit row; delete test records.
- Speech test report (section 4.2).

## 11. Not verified

- `shop_settings.role_permissions` for Location 2 (Q14).
- The owner plan behind `aiQuota` for Location 2 (decides 10 or 200 a day).
- That `record_audit_event` accepts actor type `ai` in production.
- Vendor prices and Lao support: from vendor pages on 2026-12-12; check again
  before choosing.
- Production RLS matches the migration files in this repository.
