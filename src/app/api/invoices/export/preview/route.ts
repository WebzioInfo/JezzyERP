import { NextRequest, NextResponse } from "next/server";
import { verifySessionVerified } from "@/lib/auth-server";
import { db } from "@/db/prisma/client";
import { exportDates } from "@/features/billing/utils/exportDates";

export async function GET(req: NextRequest) {
    try {
        const session = await verifySessionVerified();
        if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const searchParams = req.nextUrl.searchParams;
        const range = searchParams.get("range") || "all";
        const startDate = searchParams.get("startDate");
        const endDate = searchParams.get("endDate");
        const clientId = searchParams.get("clientId");
        const status = searchParams.get("status");
        const gstType = searchParams.get("gstType");

        const where: any = { deletedAt: null };

        const dates = exportDates(range, startDate, endDate);
        if (dates === null) return NextResponse.json({ error: "Choose a valid date range." }, { status: 400 });
        if (dates) where.date = dates;

        // Other Filters
        if (clientId) where.clientId = clientId;
        if (status) where.status = status;
        if (gstType) where.gstType = gstType;

        const count = await db.invoice.count({ where });
        
        const invoices = await db.invoice.findMany({
            where,
            select: {
                id: true,
                invoiceNo: true,
                date: true,
                grandTotal: true,
                client: { select: { name: true } }
            },
            orderBy: { date: 'desc' },
            take: 100
        });

        // Estimation: Roughly 150KB per PDF (based on current implementation)
        const estimatedSizeMB = (count * 0.15).toFixed(2);

        return NextResponse.json({ 
            count, 
            estimatedSize: `${estimatedSizeMB} MB`,
            invoices,
            filtersApplied: where
        });
    } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
