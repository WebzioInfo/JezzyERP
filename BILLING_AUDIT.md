# Jezzy ERP billing audit

16 December 2026

The review concentrated on the sales invoice lifecycle, payments, export APIs and the screens that use them. TypeScript, lint and build checks covered the application more broadly. No customer documents, payments or database records were changed during testing.

## Saving invoices

In a supported desktop browser, open **Invoices → Download folder → Choose location** and select a writable parent directory. The first invoice download also prompts if no preference exists. Choosing Downloads creates Downloads/Bills. Choosing Bills directly uses that directory. The app remembers the handle in this browser profile when storage is available. The browser may ask for permission again. On shared devices, use separate browser profiles or select **Browser downloads**.

The app creates Bills again if it is missing under an accessible parent. A repeated download gets a suffix such as (1). If permission fails, the browser handles the download. Cancelling the picker stops the operation. Folder selection applies to invoice PDFs and bulk invoice ZIPs. Email uses the same PDF filename. WhatsApp requires manually attaching the saved file.

## Findings addressed

| Area | Observed failure | Change |
| --- | --- | --- |
| Document identity | The file used the internal sequence, which can differ from the issued number. | Use the printed number with its prefix and financial year. Replace unsafe characters. Remove the competing sequence column. |
| Invoice edits | The form could omit freight, replace a saved billing address or reset the tax choice on load. | Load freight and preserve the saved snapshot until the customer changes. |
| Totals | Hidden freight, zero-rated products defaulting to 18%, or nonzero rates in no-GST mode could change charges. | Apply switches consistently and recompute invoice lines and totals on the server. Reject inconsistent submitted totals. |
| Tax display | The preview used fixed rates and the PDF attributed the first rate to the whole invoice. | Display stored totals, group HSN by rate and reconcile odd paise between components. |
| Receipts | Oldest-first allocation could pay the wrong bill. Direct advances could be consumed immediately. | Target the selected invoice and client. Leave direct advances unallocated for later consumption. Record excess as a separate advance. |
| Invoice lifecycle | Legacy restoration could use a timestamp as the sequence. Stock and ledger changes could partially complete. | Reserve identifiers while trashed, assign legacy restores a new internal sequence and perform the lifecycle changes in transactions. Block trash with allocations and permanent deletion of active or payment-linked invoices. |
| Exports | Empty or invalid selections could return a wider export. Preview responses could arrive out of order. | Share date filters, use India calendar days, reject invalid ranges and ignore stale previews. Check EXPORT_SUMMARY.txt inside ZIPs for individual failures. |
| Usability | Trash links could lead to missing records. Some invoice actions were available for ineligible states. | Remove invalid actions, expose partial payments, improve preview retry, and provide feedback for blocked WhatsApp windows and missing e-way bill attachments. |

## Follow-up audit

Sales creation, editing, restoration and the spreadsheet and OCR sales import paths now share a posting method. Revenue receives the subtotal. Output CGST and SGST or output IGST receive tax. A separate rounding entry reconciles the customer balance to the issued total. The implementation rejects inconsistent totals over half a rupee. The existing profit summary does not include the rounding account. Purchase input tax eligibility and historical reclassification still require business review.

Payment edits update the posting, method, date and affected allocations inside one transaction. Amount edits to split or consumed advances require review. Supplier payments use vendor and purchase identifiers and check available funds and purchase liability. Partial purchases remain RECEIVED until fully paid, as the current purchase enum has no PARTIAL state. The supplier form appears on received purchases. Purchase deletion and editing reject allocated bills. Archive completion logging now waits for archive finalization.

### Release requirements

No changes were applied to the existing database. Compare the deployed schema with prisma/schema.prisma on a restored copy, particularly vendorId, purchaseId, allocations and accounts.type. The supplied prisma/ledger-accounts.sql expects the original account enum exactly as declared in this repository. Apply the reviewed enum extension before using the new posting code and regenerate Prisma Client. The SQL does not install missing supplier columns. Never use the synthetic test setup on company data.

Run scripts/reconcile-ledger.sql on a restored copy to list mismatched allocations, missing or duplicate payment postings, invoice settlement discrepancies and differences between billed and posted amounts. Investigate exceptions against source documents before authorizing corrections. No automatic backfill was performed.

### Verification

- TypeScript, production build, git diff whitespace checks and ESLint over src with zero warnings passed.
- Seven regression tests passed with node --test scripts/billing.test.cjs.
- scripts/isolated-ledger.cjs ran against an empty MariaDB 11.4.5 fixture using the MySQL Prisma schema. Sales, split GST, IGST, both directions of rounding, customer payment changes, rollback, advances, supplier settlement, funds checks and rejection of duplicate and unmatched supplier payments passed.
- The read-only report returned no rows on clean fixtures and detected deliberately inconsistent payment and GST amounts introduced in a rolled-back test transaction.
- scripts/isolated-browser.cjs exercised a production build in headless Edge. It logged in, selected browser downloads, downloaded JEZZY_42_TEST.pdf for invoice 42 with sequence 43 and recorded a supplier payment. The database confirmed PAID. Native folder permission UI was simulated in the regression suite.
- To reproduce the database tests, use an empty local fixture on port 39561 named jezzy_synthetic_2. Set JEZZY_TEST_URL to its MySQL URL and provision only that empty database from the Prisma schema. Run node scripts/isolated-ledger.cjs, build against that fixture and then run node scripts/isolated-browser.cjs with Playwright Core and Edge available. The browser test writes synthetic records and resets the synthetic user's password.

These checks cover specific flows. They do not establish tax compliance, verify historical records, test supplier schema upgrades on legacy data, or cover all browser layouts, external messaging, concurrency, loans, procurement, migration and reporting scenarios.
