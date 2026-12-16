// Invoice dates are stored as UTC midnight from the calendar date on the form.
export function businessDate(now = new Date()) {
    return new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
}

export function exportDates(range: string, start?: string | null, end?: string | null, now = new Date()) {
    const today = new Date(businessDate(now));
    const day = 86400000;
    const offset = (days: number) => new Date(today.getTime() + days * day);
    const month = (delta: number) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + delta, 1));
    switch (range) {
        case "today": return { gte: today, lt: offset(1) };
        case "yesterday": return { gte: offset(-1), lt: today };
        case "last7": return { gte: offset(-6), lt: offset(1) };
        case "last30": return { gte: offset(-29), lt: offset(1) };
        case "thisMonth": return { gte: month(0), lt: month(1) };
        case "lastMonth": return { gte: month(-1), lt: month(0) };
        case "all": return undefined;
        case "custom": {
            const valid = (d?: string | null): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)
                && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
            if (valid(start) && valid(end) && start <= end) {
                return { gte: new Date(start), lt: new Date(Date.parse(end) + day) };
            }
        }
    }
    return null;
}
