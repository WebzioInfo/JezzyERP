// node --test scripts/billing.test.cjs (Node 24)
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const ts = require("typescript");
const { pricedBill } = require("../src/utils/financials.ts");
const { calculateInvoiceStatus } = require("../src/utils/financial-status.ts");
const { AllocationService } = require("../src/features/billing/services/AllocationService.ts");
const { invoiceFileName, splitTax } = require("../src/features/billing/utils/invoiceFile.ts");
const { exportDates } = require("../src/features/billing/utils/exportDates.ts");
const { downloadBills } = require("../src/features/billing/utils/billDownloads.ts");

// Run the actual server PDF renderer with an in-memory database fixture.
function renderer(invoice) {
    const file = require.resolve("../src/features/billing/services/InvoicePdfService.ts");

    const db = {
        invoice: { findFirst: async () => invoice },
        product: { findMany: async () => [] },
        companySetting: { findFirst: async () => ({ companyName: "Example", showLogo: false }) }
    };
    const imports = {
        "server-only": {}, "@/db/prisma/client": { db },
        "@/utils/financials": require("../src/utils/financials.ts"),
        "../utils/invoiceFile": require("../src/features/billing/utils/invoiceFile.ts")
    };
    return loadService(file, imports).InvoicePdfService;
}

function loadService(file, imports) {
    const local = createRequire(file);
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true }
    });
    const output = {};
    new Function("require", "exports", outputText)(id => imports[id] ?? local(id), output);
    return output;
}

test("issued invoice 42 with sequence 43, mixed rates and one HSN", async () => {
    const decimal = n => ({ toNumber: () => n, toString: () => String(n) });
    const service = renderer({
        id: "test", invoiceNo: "JE/B2B/42/26-27", sequenceNumber: 43, billingName: "Example Co",
        date: new Date("2026-12-01"), gstType: "CGST_SGST", client: { name: "Renamed" },
        subTotal: decimal(200), taxTotal: decimal(23), grandTotal: decimal(223),
        lineItems: [5, 18].map(tax => ({ qty: 1, rate: decimal(100), description: "Item", hsn: "1234",
            taxPercent: decimal(tax), taxAmount: decimal(tax) }))
    });
    for (const format of ["ORIGINAL", "THERMAL"]) {
        const { buffer, fileName } = await service.generateInvoicePdf("test", format);
        assert.equal(fileName, "JEZZY_JE-B2B-42-26-27_EXAMPLE.pdf");
        const pdf = buffer.toString("latin1");
        assert.match(pdf, /^%PDF/);
        assert.ok(pdf.includes("JE/B2B/42/26-27"));
        if (format === "ORIGINAL") {
            assert.ok(pdf.includes("(2.5%)") && pdf.includes("(9%)"));
            assert.ok(!pdf.includes("Output CGST @"));
        }
    }
});

test("safe filenames preserve leading zeroes, reject missing numbers", () => {
    assert.equal(invoiceFileName("0042", " Test Ltd"), "JEZZY_0042_TEST.pdf");
    assert.doesNotMatch(invoiceFileName('A/42"', 'x:y'), /[\/":]/);
    assert.throws(() => invoiceFileName(" ", "test"));
});

test("Bills is created, reused and duplicate copies never replace the original", async t => {
    const saved = new Map();
    let picks = 0;
    const parent = {
        name: "Downloads", requestPermission: async () => "granted",
        async getDirectoryHandle(name, options) {
            assert.equal(name, "Bills");
            assert.ok(options.create);
            return {
                async getFileHandle(file, opts) {
                    if (!opts && !saved.has(file)) throw new DOMException("", "NotFoundError");
                    return { createWritable: async () => ({
                        write: async blob => saved.set(file, await blob.text()), close: async () => {}
                    }) };
                }
            };
        }
    };
    global.window = { showDirectoryPicker: async () => { picks++; return parent; } };
    t.after(() => { delete global.window; });
    let count = 0;
    t.mock.method(global, "fetch", async url => {
        const zip = url.endsWith("export");
        return new Response(String(++count), { headers: {
            "Content-Disposition": zip ? 'attachment; filename="bills.zip"' : 'attachment; filename="42.pdf"',
            "Content-Type": zip ? "application/zip" : "application/pdf"
        }});
    });
    await downloadBills({ invoiceId: "42" });
    await downloadBills({ invoiceId: "42" });
    await downloadBills({ invoiceIds: ["42"], format: "ORIGINAL" });
    assert.equal(picks, 1);
    assert.deepEqual([...saved], [["42.pdf", "1"], ["42 (1).pdf", "2"], ["bills.zip", "3"]]);
});

test("disabled freight and no-GST override hidden rates", () => {
    const bill = { items: [{ qty: 2, rate: 50, taxPercent: 18 }], gstType: "IGST",
        freightAmount: 100, freightTaxPercent: 5, isFreightCollect: false };
    assert.equal(pricedBill(bill).grandTotal, 118);
    bill.isFreightCollect = true;
    assert.equal(pricedBill(bill).grandTotal, 223);
    const exempt = pricedBill({ ...bill, gstType: "NONE" });
    assert.equal(exempt.grandTotal, 200);
    assert.equal(exempt.items[0].taxAmount, 0);
    assert.equal(exempt.freightTaxPercent, 0);
    assert.deepEqual(splitTax(5.01), [2.51, 2.5]);
});

test("explicit payments target the chosen bill and settle the last paise", async () => {
    const docs = ["older", "42"].map(id => ({ id, isFinalized: true, grandTotal: 100, allocations: [] }));
    const tx = {
        payment: { findUnique: async () => ({ amount: 100, allocations: [] }) },
        invoice: {
            findMany: async ({ where }) => docs.filter(d => d.id === where.id && where.clientId === "c"),
            findUnique: async () => docs[1], update: async ({ data }) => Object.assign(docs[1], data)
        },
        paymentAllocation: { create: async ({ data }) => docs.find(d => d.id === data.invoiceId).allocations.push(data) }
    };
    const pay = (amount, client = "c") => AllocationService.allocateClientPayment(tx, "p", client, amount, "42");
    await assert.rejects(pay(1, "other"));
    await pay(99.99);
    assert.equal(docs[1].status, "PARTIAL");
    await assert.rejects(pay(0.02));
    await pay(0.01);
    assert.equal(docs[1].status, "PAID");
    assert.equal(docs[0].allocations.length, 0);
    assert.equal(calculateInvoiceStatus({ isFinalized: true, grandTotal: 0.8, allocations: [{amount: 0.7}, {amount: 0.1}] }), "PAID");
});

test("date filters use Indian calendar days and include the full custom end date", () => {
    const dates = exportDates("last7", null, null, new Date("2026-03-31T19:00Z"));
    assert.equal(dates.gte.toISOString().slice(0, 10), "2026-03-26");
    assert.equal(dates.lt.toISOString().slice(0, 10), "2026-04-02");
    assert.equal(exportDates("custom", "2026-02-30", "2026-03-01"), null);
    assert.equal(exportDates("custom", "2026-03-02", "2026-03-01"), null);
    assert.equal(exportDates("custom", "2026-03-01", "2026-03-01").lt.getUTCDate(), 2);
});

test("legacy trash restore discards the Unix timestamp and replays stock and ledger once", async () => {
    const file = require.resolve("../src/features/billing/services/InvoiceService.ts");
    const record = { id: "42", invoiceNo: "JE/B2B/42/26-27-DEL-1700000000000", sequenceNumber: -1700000000,
        grandTotal: 100, clientId: "c", deletedAt: new Date(), lineItems: [{productId: "x", qty: 2}], _count: { allocations: 0 } };
    const stock = [], ledger = [], audit = [];
    const tx = {
        invoice: {
            findUnique: async ({where}) => (where.deletedAt === null) === (record.deletedAt === null) ? record : null,
            aggregate: async () => ({ _max: { sequenceNumber: 43 } }),
            update: async ({data}) => Object.assign(record, data)
        },
        ledgerEntry: { deleteMany: async () => ledger.pop() }
    };
    const { InvoiceService } = loadService(file, {
        "@/db/prisma/client": { db: { $transaction: async fn => fn(tx) } },
        "@prisma/client": { Prisma: { TransactionIsolationLevel: { Serializable: "Serializable" } } },
        "../repositories/InvoiceRepository": { InvoiceRepository: class {} },
        "@/features/inventory/services/StockService": {
            StockService: { recordChange: async args => { assert.equal(args.tx, tx); stock.push(args.quantityChange); } },
            StockLogType: { ADD: "ADD", REMOVE: "REMOVE" }
        },
        "@/lib/validation": {}, "../validators/invoiceSchema": {}, "@/utils/financial": {},
        "@/utils/financial-status": {}, "@/utils/financials": {},
        "@/utils/serialization": { serializePrisma: item => item },
        "@/lib/audit": { recordAuditLog: async (client, entry) => { assert.equal(client, tx); audit.push(entry.action); } },
        "./FinanceService": { FinanceService: {
            postSale: async (client, data) => { assert.equal(client, tx); ledger.push(data.grandTotal); },
            recordTransaction: async (client, data) => { assert.equal(client, tx); ledger.push(data.amount); }
        } },
        "./AllocationService": { AllocationService: { consumeClientAdvance: async () => {} } }
    });
    const service = new InvoiceService();
    await service.restoreInvoice("42", "user");
    assert.equal(record.sequenceNumber, 44);
    assert.equal(record.invoiceNo, "JE/B2B/42/26-27");
    assert.deepEqual(ledger, [100]);
    await assert.rejects(service.restoreInvoice("42", "user"));
    record._count.allocations = 1;
    await assert.rejects(service.softDeleteInvoice("42", "user"));
    record._count.allocations = 0;
    await service.softDeleteInvoice("42", "user");
    await assert.rejects(service.softDeleteInvoice("42", "user"));
    assert.deepEqual(stock, [-2, 2]);
    assert.deepEqual(ledger, []);
    assert.deepEqual(audit, ["INVOICE_RESTORED", "INVOICE_TRASHED"]);
    assert.equal(record.sequenceNumber, 44);
});
