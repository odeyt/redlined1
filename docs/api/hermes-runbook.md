# Hermes (D1) runbook

Hermes lets Odey run **D1 Imports - Location 2** from Telegram: look things
up, and draft intakes, estimates and invoices that Odey approves. It cannot
send, approve, take payment, void or delete. Why it is built this way:
[hermes-integration-audit.md](hermes-integration-audit.md).

## Turn it off

Any one of these stops Hermes changing anything, on its next request.

| How | What to do | What stops |
|---|---|---|
| Telegram | Send Hermes `/stop` | Saving. Looking things up still works. `/resume` undoes it |
| RedlineD1 | Settings → API Keys → `HERMES-D1` → Revoke | Everything, for good. A new key is needed |
| Supabase | `UPDATE feature_flags SET enabled = false WHERE flag_key = 'api_v1_shop_ops';` | Saving, job cards, repair orders and payments |
| Server | `setup.sh off` | Everything |

If the key may have leaked, revoke it. The flag alone leaves it able to read
customers, vehicles, estimates and invoices.

## On the server

This repository is public, so the server's own commands (logs, restart, unlock,
replace the key, what each error means) are kept out of it, in `SERVER.md` with
the Hermes service. `setup.sh` below is that service's script.

## First rollout

> Previews use the **real database**. The draft test makes real records.

### 1. Preview

1. Push the branch and open a PR. Vercel builds a preview.
2. In the Supabase SQL editor, run
   `supabase/migrations/2026-12-11_api_v1_shop_ops_flag.sql`, then turn both
   flags on for previews only:

   ```sql
   INSERT INTO feature_flags (flag_key, display_name, description, enabled, scope, environment)
   VALUES
     ('api_v1_documents', 'API v1 documents', 'Previews only', true, 'environment', 'staging'),
     ('api_v1_shop_ops', 'API v1 shop operations', 'Previews only', true, 'environment', 'staging')
   ON CONFLICT DO NOTHING;
   ```

   Check it: both rows must say `enabled = true`.

   ```sql
   SELECT flag_key, scope, environment, shop_id, enabled FROM feature_flags
   WHERE flag_key IN ('api_v1_documents', 'api_v1_shop_ops');
   ```

### 2. Read-only test

1. On the preview, switch to **D1 Imports - Location 2**. Settings → API Keys →
   **Hermes: read only**. Name it `HERMES-TEST`.
2. On the server, run `setup.sh bridge`. Give it the preview's address and
   paste the key. Every line must say `PASS`.

### 3. Draft test

1. On the preview, make a key with **Hermes: intake + drafts**, named
   `HERMES-D1`. Revoke `HERMES-TEST`. Run `setup.sh bridge` again with the new key.
2. Run `setup.sh plugin`. It restarts Hermes.
3. In Telegram: one intake, one estimate, one invoice, one photo with a VIN, and
   `brief`. Check each in RedlineD1, then delete the test records there.
4. Try `/stop`, then `ok` on a waiting estimate. Nothing may save. Then `/resume`.

**Stop here. Odey decides whether to go to production.**

### 4. Production

1. Merge the PR.
2. Turn both flags on for Location 2 only:

   ```sql
   INSERT INTO feature_flags (flag_key, display_name, description, enabled, scope, shop_id)
   VALUES
     ('api_v1_documents', 'API v1 documents', 'D1 Imports - Location 2', true, 'shop', '90b72748-bf01-4456-999f-f4ba48091606'),
     ('api_v1_shop_ops', 'API v1 shop operations', 'D1 Imports - Location 2', true, 'shop', '90b72748-bf01-4456-999f-f4ba48091606')
   ON CONFLICT DO NOTHING;
   ```

   Run the check from step 1 again.
3. Revoke the preview `HERMES-D1` and make a new one in production. Run
   `setup.sh bridge` with `https://www.redlined1.com`, then `setup.sh unlock`.
4. Test each thing once more in Telegram.
5. Remove the preview rows:
   `DELETE FROM feature_flags WHERE scope = 'environment' AND environment = 'staging' AND flag_key = 'api_v1_shop_ops';`
