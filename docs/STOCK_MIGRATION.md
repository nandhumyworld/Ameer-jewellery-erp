# One-time stock migration from the old app

The stock files themselves stay in `stocks_import/` and are never committed.

## What gets carried over
These are copied exactly as the old app has them; nothing is corrected:
- tag number
- item name
- gross and net weight (stone weight = gross − net)
- purity
- fixed price

Other fields:
- **Metal:** gold_22k becomes Gold 916, and silver becomes Silver.
- **Old barcode:** stored as `legacy_barcode` and not shown on screen. Scanning uses the tag number only.
- **Old Product ID:** stored as `legacy_id`.
- **Entry date:** becomes the item's added date (`created_at`).
- **Sold items:** imported as SOLD, so the tag stays reserved and can't be billed.

## Tag numbers
- Each category has its own prefix, number range and counter. These live in the `stock_categories` table (migration 003).
  - Silver categories use numbers 1–8999, for example P1173 and C445.
  - Gold 916 categories use 9001 and up, for example C9012 and R9081.
- Counters only go up. They were seeded above the rows held back for a later load, so the next 92.50 ring is 95R386.
- The same number written differently counts as the same tag, and the database enforces this: P50 = P050 = P-050, and 95R1 = 95R001.

## Steps
1. Convert the old export:
   `node scripts/legacy-stock-convert.js "stocks_import/<old export>.xlsx" stocks_import/Ameer_Stock_Import_LEGACY.xlsx`
   - Read the `Totals` and `Checks` sheets.
2. Do a dry run on a local or test database first:
   - Upload `Stock_Import` on **Excel & Sales → Import**.
   - Check:
     - the item count;
     - gold and silver grams, which must match the `Totals` sheet;
     - the next tag for each category, under Stock → Category.
3. Load UAT the same way, and later production.
   - Loading the same file again adds nothing: every row is skipped as an existing tag.

## Later, after the shop has corrected the data
These rules are not enforced yet:
- purity limited to an agreed list (916 / 925 / 75 …);
- metal type limited to an agreed list;
- a fixed price must not equal the weight;
- weight is required unless a fixed price is set;
- an unknown status or tray is rejected.

Add them in a new migration once the data is clean.
