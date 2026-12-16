-- Read-only exception report for a restored copy. No changes to financial history.
START TRANSACTION READ ONLY;

-- A specific payment must target the stated party and document.
SELECT p.id, p.amount, COALESCE(SUM(a.amount),0) allocated
FROM payments p
LEFT JOIN payment_allocations a ON a.paymentId=p.id
LEFT JOIN invoices i ON i.id=a.invoiceId
LEFT JOIN purchases b ON b.id=a.purchaseId
WHERE p.deletedAt IS NULL
GROUP BY p.id,p.amount,p.invoiceId,p.purchaseId,p.clientId,p.vendorId
HAVING (p.clientId IS NULL) = (p.vendorId IS NULL)
 OR allocated > p.amount
 OR ((p.invoiceId IS NOT NULL OR p.purchaseId IS NOT NULL) AND allocated <> p.amount)
 OR SUM(CASE WHEN a.id IS NOT NULL AND (
    (a.invoiceId IS NULL) = (a.purchaseId IS NULL) OR a.amount <= 0
    OR NOT (i.clientId <=> p.clientId) OR NOT (b.vendorId <=> p.vendorId)
    OR i.deletedAt IS NOT NULL OR b.deletedAt IS NOT NULL
    OR (p.invoiceId IS NOT NULL AND NOT (p.invoiceId <=> a.invoiceId))
    OR (p.purchaseId IS NOT NULL AND NOT (p.purchaseId <=> a.purchaseId))
 ) THEN 1 ELSE 0 END) > 0;

-- Missing, duplicate, wrong account or wrong amount.
SELECT p.id,p.amount,COUNT(l.id) postings
FROM payments p LEFT JOIN ledger_entries l ON l.referenceType='PAYMENT' AND l.referenceId=p.id
LEFT JOIN accounts d ON d.id=l.debitAccountId
LEFT JOIN accounts c ON c.id=l.creditAccountId
WHERE p.deletedAt IS NULL
GROUP BY p.id,p.amount
HAVING postings <> 1 OR SUM(CASE WHEN l.amount=p.amount AND
 ((p.clientId=c.clientId AND d.type=IF(p.method='CASH','CASH','BANK'))
 OR (p.vendorId=d.vendorId AND c.type=IF(p.method='CASH','CASH','BANK'))) THEN 1 ELSE 0 END) <> 1;

-- Historic gross revenue, missing tax, wrong customer balance and rounding.
SELECT i.id,i.invoiceNo,i.grandTotal,
 SUM(IF(c.type='REVENUE',l.amount,0)) sales,
 SUM(IF(c.type='GST_OUTPUT',l.amount,0)) outputTax,
 SUM(IF(d.clientId=i.clientId,l.amount,0)-IF(c.clientId=i.clientId,l.amount,0)) receivable
FROM invoices i LEFT JOIN ledger_entries l ON l.referenceType='INVOICE' AND l.referenceId=i.id
LEFT JOIN accounts d ON d.id=l.debitAccountId
LEFT JOIN accounts c ON c.id=l.creditAccountId
WHERE i.deletedAt IS NULL AND i.isFinalized=1 AND i.status <> 'CANCELLED'
GROUP BY i.id,i.invoiceNo,i.grandTotal,i.subTotal,i.taxTotal
HAVING sales <> i.subTotal OR outputTax <> i.taxTotal OR receivable <> i.grandTotal;

SELECT i.id,i.invoiceNo,i.status,COALESCE(SUM(a.amount),0) paid
FROM invoices i LEFT JOIN payment_allocations a ON a.invoiceId=i.id
WHERE i.deletedAt IS NULL AND i.isFinalized=1 AND i.status <> 'CANCELLED'
GROUP BY i.id,i.invoiceNo,i.status,i.grandTotal
HAVING paid > i.grandTotal OR (paid=i.grandTotal) <> (i.status='PAID')
 OR (paid>0 AND paid<i.grandTotal) <> (i.status='PARTIAL');
ROLLBACK;
