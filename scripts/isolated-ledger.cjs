const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const ts = require("typescript");
const url = new URL(process.env.JEZZY_TEST_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, "39561");
assert.match(url.pathname, /^\/jezzy_synthetic(?:_\d+)?$/);
assert.equal(url.search, "");
const prisma = require("@prisma/client");
const db = new prisma.PrismaClient({datasourceUrl:url.href});
const loaded = new Map();
function service(file) {
    const full = path.resolve(file + ".ts");
    if (loaded.has(full)) return loaded.get(full);
    const output = {};
    loaded.set(full, output);
    const js = ts.transpileModule(fs.readFileSync(full,"utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop:true }
    }).outputText;
    new Function("require","exports",js)(id => {
        if (id === "@/db/prisma/client") return { db, default: db };
        if (id.startsWith("@/")) return service("src/"+id.slice(2));
        if (id.startsWith(".")) return service(path.resolve(path.dirname(full),id));
        if (id === "server-only") return {};
        return require(id);
    },output);
    return output;
}

async function test() {
    assert.equal(await db.user.count(),0,"Requires an empty disposable database");
    const base = "src/features/billing/services/";
    const { FinanceService: finance } = service(base+"FinanceService");
    const { PaymentService: payments } = service(base+"PaymentService");
    const { AllocationService: allocation } = service(base+"AllocationService");
    const user = await db.user.create({data:{email:"test@example.invalid",passwordHash:"disabled"}});
    const party = {name:"Test",address1:"Test",state:"Kerala"};
    const client = await db.client.create({data:party});
    const vendor = await db.vendor.create({data:party});
    const date = new Date();
    const document = {date,subTotal:100,taxTotal:18.01,grandTotal:118,sequenceNumber:43,isFinalized:true};
    const bill = await db.invoice.create({data:{...document,invoiceNo:"42",clientId:client.id,status:"SENT"}});
    await db.$transaction(tx => finance.postSale(tx,bill));
    const balance = async name => finance.getAccountBalance((await db.account.findUniqueOrThrow({where:{name}})).id);
    assert.equal(await balance("System REVENUE Account"),-100);
    assert.equal(await balance("Output CGST"),-9.01);
    assert.equal(await balance("Output SGST"),-9);
    assert.equal(await balance("Invoice rounding"),0.01);
    assert.equal(await balance("Receivable: Test"),118);
    const receive = {partyId:client.id,partyType:"CLIENT",invoiceId:bill.id,method:"CASH",amount:118,paidAt:date,recordedBy:user.id};
    const payment = await payments.recordPayment(receive);
    assert.equal(await balance("Receivable: Test"),0);
    await payments.editPayment(payment.id,{amount:100,method:"BANK_TRANSFER"},user.id);
    assert.equal(await balance("Receivable: Test"),18);
    assert.equal(await balance("System CASH Account"),0);
    assert.equal(await balance("System BANK Account"),100);
    await assert.rejects(payments.editPayment(payment.id,{amount:119},user.id),/exceeds/);
    assert.equal(await balance("System BANK Account"),100);
    assert.equal(Number((await db.paymentAllocation.findFirstOrThrow()).amount),100);
    const purchase = await db.purchase.create({data:{...document,purchaseNo:"P1",vendorId:vendor.id}});
    const supplier = await finance.getPartyAccount(vendor.id,"SUPPLIER");
    await finance.recordTransaction(db,{debitAccountId:(await finance.getSystemAccount("PURCHASE")).id,
        creditAccountId:supplier.id,amount:118,referenceType:"PURCHASE",referenceId:purchase.id,date});
    const pay = {partyId:vendor.id,partyType:"SUPPLIER",purchaseId:purchase.id,method:"BANK_TRANSFER",paidAt:date,amount:80,recordedBy:user.id};
    const paid = await payments.recordPayment(pay);
    assert.equal(paid.vendorId,vendor.id);
    assert.equal(await balance("Payable: Test"),-38);
    await assert.rejects(payments.recordPayment({...pay,amount:38}),/Insufficient/);
    assert.equal(await balance("System BANK Account"),20);
    await payments.recordPayment({...receive,invoiceId:null,amount:40,method:"BANK_TRANSFER"});
    assert.equal(await allocation.getUnallocatedBalance(db,client.id,"CLIENT"),40);
    await payments.recordPayment({...pay,amount:38});
    assert.equal((await db.purchase.findUniqueOrThrow({where:{id:purchase.id}})).status,"PAID");
    assert.equal(await balance("Payable: Test"),0);
    await assert.rejects(payments.recordPayment({...pay,amount:1}),/unavailable/);
    const interstate = await db.invoice.create({data:{...document,sequenceNumber:44,invoiceNo:"43",
        clientId:client.id,gstType:"IGST",taxTotal:17.75,status:"SENT"}});
    await db.$transaction(tx => finance.postSale(tx,interstate));
    assert.equal(await balance("Output IGST"),-17.75);
    assert.equal(await balance("Invoice rounding"),-0.24);
    const cash = await db.purchase.create({data:{...document,sequenceNumber:44,purchaseNo:"P2",vendorId:vendor.id}});
    await assert.rejects(payments.recordPayment({...pay,purchaseId:cash.id,amount:1}),/matching supplier payable/);
    assert.equal(await balance("Payable: Test"),0);
    console.log("PASS GST, receipt, edit, rollback, advance, supplier partial and final payment, duplicate rejection");
}
test().finally(()=>db.$disconnect());
