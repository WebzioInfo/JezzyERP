import { verifySessionVerified } from "@/lib/auth-server";
import { db } from "@/db/prisma/client";
import { NextRequest, NextResponse } from "next/server";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!await verifySessionVerified()) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const invoice = await (db.invoice as any).findUnique({
      where: { id, deletedAt: null },
      include: {
        client: true,
        allocations: true,
      },
    });

    if (!invoice) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    return NextResponse.json(invoice);
  } catch (error) {
    console.error("Failed to fetch invoice:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
