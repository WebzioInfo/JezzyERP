import { ParsedDocument, ParsedLineItem, ConfidenceScore } from "./types";

function buildScore(value: any, confidence: number): ConfidenceScore {
    return { value, confidence };
}

const MONTH_MAP: Record<string, string> = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};

function normalizeDate(raw: string): string {
    const cleaned = raw.trim().replace(/,/g, " ").replace(/\s+/g, " ");

    // YYYY-MM-DD or YYYY/MM/DD
    let m = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) {
        const [, y, mo, d] = m;
        return `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
    }

    // DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY (2 or 4 digit year)
    m = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (m) {
        let [, d, mo, y] = m;
        if (y.length === 2) y = `20${y}`;
        const day = parseInt(d, 10);
        const month = parseInt(mo, 10);
        if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
            return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        }
    }

    // DD-MMM-YYYY or DD MMM YYYY (e.g. 31-Dec-26, 31 Dec 2026)
    m = cleaned.match(/^(\d{1,2})[-/.\s]+([A-Za-z]{3,9})[-/.\s]+(\d{2,4})$/);
    if (m) {
        let [, d, mon, y] = m;
        const mo = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
        if (mo) {
            if (y.length === 2) y = `20${y}`;
            return `${y}-${mo}-${d.padStart(2, "0")}`;
        }
    }

    const fallback = new Date(cleaned);
    if (!isNaN(fallback.getTime())) {
        return fallback.toISOString().split("T")[0];
    }

    return "";
}

function cleanNum(val: string | number): number {
    return parseFloat(String(val).replace(/,/g, "").replace(/[^\d.-]/g, "")) || 0;
}

export function parseGstInvoice(text: string): Partial<ParsedDocument> {
    const lines = text.split(/\r?\n/).map(l => l.replace(/\t+/g, "  ").trim()).filter(l => l.length > 0);

    // 1. Extract GSTIN
    const gstMatch = text.match(/(?:GSTIN\/UIN|GSTIN|GST\s*No|GST)\s*[:.#-]?\s*([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1})/i);
    const vendorGst = gstMatch ? gstMatch[1] : (text.match(/\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}\b/)?.[0] || "");
    const vendorGstScore = vendorGst ? (gstMatch ? 0.95 : 0.8) : 0;

    // 2. Extract Vendor Name & Address
    const genericHeaders = ["TAX INVOICE", "PROFORMA INVOICE", "INVOICE", "CASH MEMO", "BILL", "ORIGINAL", "DUPLICATE", "ACK NO", "ACK DATE", "IRN", "E-WAY", "E-INVOICE"];
    let vendorName = "";
    let vendorAddress = "";
    const businessSuffixes = ["PVT", "LTD", "LIMITED", "LLP", "INDUSTRIES", "ENTERPRISES", "CORP", "INC", "TRADING", "TRADERS", "SOLUTIONS", "SONS", "ASSOCIATES"];

    for (let i = 0; i < Math.min(lines.length, 15); i++) {
        const line = lines[i].trim();
        const upperLine = line.toUpperCase();

        if (genericHeaders.some(h => upperLine.includes(h)) ||
            line.length < 3 ||
            line.includes("Page") ||
            line.match(/^[0-9\s\-]+$/) ||
            line.match(/GSTIN/i) ||
            line.match(/^[a-f0-9]{10,}$/i) ||
            line.match(/^[A-Z0-9]{10,}$/)
        ) {
            continue;
        }

        if (businessSuffixes.some(s => upperLine.includes(s)) || (!vendorName && line.length > 5)) {
            vendorName = line;
            vendorAddress = lines.slice(i + 1, i + 4).join(", ");
            break;
        }
    }
    const vendorNameScore = vendorName ? (businessSuffixes.some(s => vendorName.toUpperCase().includes(s)) ? 0.9 : 0.6) : 0;

    // 3. Extract Meta Details
    const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const vendorEmail = emailMatch ? emailMatch[0] : "";

    const phoneMatch = text.match(/(?:Contact|Phone|Mobile|Tel|Ph|Mob)\s*[:.]?\s*(?:\+91[\s-]?)?([0-9]{10,12})/i);
    const vendorPhone = phoneMatch ? phoneMatch[1] : (text.match(/\b[6-9]\d{9}\b/)?.[0] || "");

    const pinMatch = text.match(/\b\d{6}\b/);
    const vendorPin = pinMatch ? pinMatch[0] : "";

    const stateMatch = text.match(/(?:State Name|State)\s*[:.]?\s*([A-Za-z\s]+?)(?:,|Code|$)/i);
    const vendorState = stateMatch ? stateMatch[1].trim() : "";

    // 4. Extract Invoice / Bill Number (handles many formats & line wraps)
    let invoiceNo = "";
    const stopWords = new Set(["DATE", "DATED", "NO", "NO.", "NUMBER", "TAX", "INVOICE", "BILL", "ORIGINAL", "DUPLICATE", "GSTIN", "CODE", "MODE", "TERMS", "REF"]);
    const invLabelRegex = /(?:Tax\s*Invoice\s*No\.?|Invoice\s*No\.?|Invoice\s*Number|Inv\.?\s*No\.?|Bill\s*No\.?|Bill\s*Number|Invoice\s*#|Inv\s*#|Voucher\s*No\.?|Doc(?:ument)?\s*No\.?|Ref\.?\s*No\.?)/i;

    const directInvMatch = text.match(new RegExp(`${invLabelRegex.source}\\s*[:.#-]?\\s*([A-Za-z0-9][A-Za-z0-9\\/_-]{1,30})`, "i"));
    if (directInvMatch && !stopWords.has(directInvMatch[1].toUpperCase())) {
        invoiceNo = directInvMatch[1].trim();
    }

    if (!invoiceNo) {
        for (let i = 0; i < lines.length; i++) {
            if (invLabelRegex.test(lines[i])) {
                // Check same line after label
                const afterLabel = lines[i].split(invLabelRegex)[1] || "";
                const token = afterLabel.match(/[:.#-]?\s*([A-Za-z0-9][A-Za-z0-9\/_-]{1,30})/);
                if (token && !stopWords.has(token[1].toUpperCase())) {
                    invoiceNo = token[1].trim();
                    break;
                }
                // Check next 1-2 lines
                for (let j = 1; j <= 2 && i + j < lines.length; j++) {
                    const candidate = lines[i + j].trim();
                    const candMatch = candidate.match(/^([A-Za-z0-9][A-Za-z0-9\/_-]{1,30})$/);
                    if (candMatch && !stopWords.has(candMatch[1].toUpperCase()) && /\d/.test(candMatch[1])) {
                        invoiceNo = candMatch[1];
                        break;
                    }
                }
                if (invoiceNo) break;
            }
        }
    }
    const invoiceNoScore = invoiceNo ? (directInvMatch ? 0.9 : 0.7) : 0;

    // 5. Extract Date (handles DD-MM-YYYY, DD/MM/YYYY, DD-MMM-YY, YYYY-MM-DD, etc.)
    let date = "";
    const dateRegex = /(?:Invoice\s*Date|Bill\s*Date|Date\s*of\s*Issue|Date\s*of\s*Supply|Dated|Date)\s*[:.]?\s*(\d{1,2}[-/.\s]+(?:[A-Za-z]{3,9}|\d{1,2})[-/.\s]+\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/i;
    const dateMatch = text.match(dateRegex);
    if (dateMatch) {
        date = normalizeDate(dateMatch[1]);
    }
    if (!date) {
        // Fallback: first standalone valid date token in header area
        const headerText = lines.slice(0, 25).join(" ");
        const anyDate = headerText.match(/\b(\d{1,2}[-/.](?:[A-Za-z]{3}|\d{1,2})[-/.]\d{2,4})\b/);
        if (anyDate) {
            date = normalizeDate(anyDate[1]);
        }
    }
    const dateScore = date ? (dateMatch ? 0.9 : 0.65) : 0;

    // 6. E-Way Bill
    const ewayMatch = text.match(/(?:E-Way Bill No|E-Way Bill|Eway No|Eway|E-Way)\s*[:.]?\s*(\d{12})/i);
    const ewayBill = ewayMatch ? ewayMatch[1] : "";

    // 7. Extract Line Items (Multi-format Parser)
    const items: ParsedLineItem[] = [];
    const ignoreRowRegex = /CGST|SGST|IGST|UTGST|CESS|ROUND\s*OFF|GRAND\s*TOTAL|SUB\s*TOTAL|TAXABLE|BANK|IFSC|ACCOUNT|GSTIN|HSN\/SAC|DESCRIPTION|PARTICULARS|AUTHORIZED|SIGNATURE|TERMS|DECLARATION|PHONE|EMAIL|ADDRESS|INVOICE\s*NO|E-?WAY|VEHICLE/i;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        // Pattern 1 & 2: Tally single-line formats
        const tallyPattern1 = /^(\d+)\s+(.+?)\s+([\d,.]+)\s+(\w+)\s+([\d,.]+)\s+([\d,.]+)\s+(\w+)\s+(\d{4,8})$/;
        const tallyPattern2 = /^(\d+)\s+(.+?)\s+(\d{4,8})\s+([\d,.]+)\s+([a-zA-Z]+)\s+([\d,.]+)\s+([a-zA-Z]+)\s+([\d,.]+)$/;

        // Pattern 3: Multi-line Tally split
        const slDescPattern = /^(\d+)\s+(.+)$/;
        const hsnStatsPattern = /^(\d{4,8})\s+([\d,.]+)\s+([a-zA-Z]+)\s+([\d,.]+)\s+([a-zA-Z]+)\s+([\d,.]+)$/;

        // Pattern 4: Generic HSN-anchored line (e.g. "1 Widget Name 39239090 10 NOS 150.00 1,500.00")
        const hsnAnchored = /^(?:\d+\s+)?(.+?)\s+(\d{4,8})\s+([\d,.]+)\s*(?:[A-Za-z]{1,6})?\s+([\d,.]+)(?:\s+(?:[A-Za-z]{1,6}|\d+%))?\s+([\d,.]+)$/;

        // Pattern 5: Generic simple row ("Widget Name 10 150.00 1,500.00" or with unit)
        const genericSimple = /^(?:\d+\s+)?([A-Za-z].{2,}?)\s+([\d,.]+)\s*(?:[A-Za-z]{1,6})?\s+([\d,.]+)\s+([\d,.]+)$/;

        let desc = "", hsn = "", unit = "NOS";
        let qty = 0, rate = 0, amount = 0;
        let matched = false;

        const m1 = line.match(tallyPattern1);
        const m2 = line.match(tallyPattern2);
        const m4 = !ignoreRowRegex.test(line) ? line.match(hsnAnchored) : null;

        if (m1) {
            [, , desc, , , , , unit, hsn] = m1;
            amount = cleanNum(m1[3]);
            rate = cleanNum(m1[5]);
            qty = cleanNum(m1[6]);
            matched = true;
        } else if (m2) {
            [, , desc, hsn, , unit] = m2;
            qty = cleanNum(m2[4]);
            rate = cleanNum(m2[6]);
            amount = cleanNum(m2[8]);
            matched = true;
        } else if (m4) {
            desc = m4[1].trim();
            hsn = m4[2];
            qty = cleanNum(m4[3]);
            rate = cleanNum(m4[4]);
            amount = cleanNum(m4[5]);
            matched = qty > 0 && rate > 0 && amount > 0;
        } else {
            // Check multi-line split
            const slMatch = line.match(slDescPattern);
            if (slMatch && i + 1 < lines.length && !ignoreRowRegex.test(line)) {
                const statsMatch = lines[i + 1].trim().match(hsnStatsPattern);
                if (statsMatch) {
                    desc = slMatch[2].trim();
                    hsn = statsMatch[1];
                    qty = cleanNum(statsMatch[2]);
                    unit = statsMatch[3];
                    rate = cleanNum(statsMatch[4]);
                    amount = cleanNum(statsMatch[6]);
                    matched = true;
                    i++;
                }
            }

            if (!matched && !ignoreRowRegex.test(line)) {
                const m5 = line.match(genericSimple);
                if (m5) {
                    desc = m5[1].trim();
                    qty = cleanNum(m5[2]);
                    rate = cleanNum(m5[3]);
                    amount = cleanNum(m5[4]);
                    // Sanity check: qty * rate should be close to amount (or within tax range)
                    if (qty > 0 && rate > 0 && amount > 0) {
                        const expected = qty * rate;
                        if (Math.abs(amount - expected) <= expected * 0.35 + 2) {
                            matched = true;
                        }
                    }
                }
            }
        }

        if (matched && desc && desc.length >= 2) {
            items.push({
                description: buildScore(desc.trim(), 0.85),
                hsn: buildScore(hsn, hsn ? 0.9 : 0),
                qty: buildScore(qty, 0.85),
                rate: buildScore(rate, 0.85),
                amount: buildScore(amount, 0.85),
                unit: buildScore(unit.toUpperCase(), 0.75),
                pkgCount: buildScore(1, 0.5),
                pkgType: buildScore("STANDARD", 0.5),
                taxPercent: buildScore(18, 0.5),
            });
        }
    }

    // 8. Extract Taxes
    let cgst = 0, sgst = 0, igst = 0;
    const cgstMatch = text.match(/CGST.*?([\d,]+\.\d{2}|[\d,]+)\s*$/im);
    if (cgstMatch) cgst = cleanNum(cgstMatch[1]);

    const sgstMatch = text.match(/SGST.*?([\d,]+\.\d{2}|[\d,]+)\s*$/im);
    if (sgstMatch) sgst = cleanNum(sgstMatch[1]);

    const igstMatch = text.match(/IGST.*?([\d,]+\.\d{2}|[\d,]+)\s*$/im);
    if (igstMatch) igst = cleanNum(igstMatch[1]);

    // 9. Extract Grand Total
    let grandTotal = 0;
    const totalMatch = text.match(/(?:Grand Total|Total Amount|Invoice Total|Net Amount|Total)\s*(?:Rs\.?|INR|₹)?\s*([\d,]+\.\d{2}|[\d,]+)/i);
    if (totalMatch) grandTotal = cleanNum(totalMatch[1]);

    return {
        vendorName: buildScore(vendorName, vendorNameScore),
        vendorGst: buildScore(vendorGst, vendorGstScore),
        vendorAddress: buildScore(vendorAddress, vendorAddress ? 0.8 : 0),
        vendorEmail: buildScore(vendorEmail, vendorEmail ? 0.9 : 0),
        vendorPhone: buildScore(vendorPhone, vendorPhone ? 0.9 : 0),
        vendorPin: buildScore(vendorPin, vendorPin ? 0.9 : 0),
        vendorState: buildScore(vendorState, vendorState ? 0.8 : 0),
        invoiceNo: buildScore(invoiceNo, invoiceNoScore),
        date: buildScore(date, dateScore),
        ewayBill: buildScore(ewayBill, ewayBill ? 0.9 : 0),
        items,
        cgst: buildScore(cgst, cgst ? 0.8 : 0),
        sgst: buildScore(sgst, sgst ? 0.8 : 0),
        igst: buildScore(igst, igst ? 0.8 : 0),
        grandTotal: buildScore(grandTotal, grandTotal ? 0.8 : 0),
    };
}
