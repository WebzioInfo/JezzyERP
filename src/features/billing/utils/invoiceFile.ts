export function invoiceFileName(invoiceNo: string, customer: string) {
    // Keep the issued number, including its series, year and leading zeros.
    // Content-Disposition's quoted filename must also be safe for Windows.
    const clean = (value: string) => value.trim().replace(/[^\w. -]/g, "-");
    const number = clean(invoiceNo);
    if (!number) throw new Error("Invoice number is missing");
    const client = clean(customer.trim().split(/\s+/)[0].toUpperCase()).slice(0, 50);
    return `JEZZY_${number}_${client || 'CLIENT'}.pdf`;
}

export function splitTax(total: number) {
    const paise = Math.round(total * 100);
    const first = Math.round(paise / 2);
    return [first / 100, (paise - first) / 100];
}
