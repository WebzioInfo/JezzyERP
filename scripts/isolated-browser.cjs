const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const assert = require("node:assert/strict");
const { PrismaClient } = require("@prisma/client");
const url = new URL(process.env.JEZZY_TEST_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port,"39561");
assert.equal(url.pathname,"/jezzy_synthetic_2");
assert.equal(url.search,"");
const db = new PrismaClient({datasourceUrl:url.href});
const {spawn} = require("node:child_process");
const {randomUUID} = require("node:crypto");

async function run(){
    const email="test@example.invalid", password=randomUUID();
    const invoice=await db.invoice.findUniqueOrThrow({where:{invoiceNo:"42"}});
    await db.user.update({where:{email},data:{passwordHash:await require("bcryptjs").hash(password,10)}});
    if(!await db.invoiceLineItem.count({where:{invoiceId:invoice.id}})) await db.invoiceLineItem.create({data:{
        invoiceId:invoice.id,description:"Fixture",qty:1,rate:100,taxPercent:18.01,taxAmount:18.01,totalAmount:118.01
    }});
    const vendor=await db.vendor.findFirstOrThrow();
    const purchase=await db.purchase.create({data:{vendorId:vendor.id,sequenceNumber:Math.floor(Math.random()*10000000)+50,
        purchaseNo:randomUUID(),date:new Date(),subTotal:10,taxTotal:0,grandTotal:10}});
    const account=async type=>(await db.account.findFirstOrThrow({where:{type}})).id;
    await db.ledgerEntry.create({data:{debitAccountId:await account("PURCHASE"),creditAccountId:await account("SUPPLIER"),
        amount:10,referenceType:"PURCHASE",referenceId:purchase.id}});
    const origin="http://localhost:39652";
    const server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","39652"],
        {windowsHide:true,env:{...process.env,DATABASE_URL:url.href,JWT_SECRET:randomUUID(),NEXT_TELEMETRY_DISABLED:"1"},stdio:"inherit"});
    let browser;
    try {
        for(let i=0;i<60;i++){
            if(server.exitCode!==null)throw Error("Fixture server stopped");
            if(await fetch(origin+"/login").then(r=>r.ok,()=>false))break;
            await new Promise(r=>setTimeout(r,500));
        }
        browser=await chromium.launch({channel:"msedge",headless:true});
        const page=await browser.newPage({baseURL:origin,acceptDownloads:true});
        page.setDefaultTimeout(30000);
        page.on("pageerror",err=>console.log(err.message.slice(0,150)));
        await page.route("**/*",route=>route.request().url().startsWith(origin)?route.continue():route.abort());
        await page.goto("/login");
        await page.fill('[name=email]',email);
        await page.fill('[name=password]',password);
        await page.click('[type=submit]');
        await page.waitForURL("**/dashboard**");
        console.log("PASS browser login");
        await page.goto("/invoices");
        await page.getByText("Download folder",{exact:true}).click();
        await page.getByText("Browser downloads",{exact:true}).click();
        await page.getByText("42",{exact:true}).first().click();
        await page.waitForURL("**/invoices/"+invoice.id);
        const [download]=await Promise.all([page.waitForEvent("download"),page.getByText("Download PDF",{exact:true}).first().click()]);
        assert.equal(download.suggestedFilename(),"JEZZY_42_TEST.pdf");
        assert.equal(await download.failure(),null);
        console.log("PASS invoice 42 download");
        await page.goto("/purchases/"+purchase.id);
        await page.locator("summary").filter({hasText:"Record supplier payment"}).click();
        const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/payments")),
            page.getByRole("button",{name:"Record payment",exact:true}).click()]);
        assert.equal(response.status(),201);
        assert.equal((await db.purchase.findUniqueOrThrow({where:{id:purchase.id}})).status,"PAID");
        console.log("PASS browser supplier payment");
    } finally {
        if(browser)await browser.close();
        server.kill();
    }
}
run().finally(()=>db.$disconnect());
