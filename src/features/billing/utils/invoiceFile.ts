export function invoiceFileName(invoiceNo: string, customer: string) {
    // Extract just the numeric sequence from invoice numbers like "JE/B2B/46/26-27" -> "46"
    const clean = (value: string) => value.trim().replace(/[^\w. -]/g, "-");
    const raw = invoiceNo.trim();
    if (!raw) throw new Error("Invoice number is missing");
    const seqMatch = raw.match(/(?:JE[\/\-][A-Za-z0-9]+[\/\-]|\/)(\d+)(?:[\/\-]|$)/i);
    const shortNo = seqMatch ? seqMatch[1] : clean(raw);
    const client = clean(customer.trim().split(/\s+/)[0].toUpperCase()).slice(0, 50);
    return `JEZZY_${shortNo}_${client || 'CLIENT'}.pdf`;
}

export function splitTax(total: number) {
    const paise = Math.round(total * 100);
    const first = Math.round(paise / 2);
    return [first / 100, (paise - first) / 100];
}
