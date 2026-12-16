import { pricedBill } from "@/utils/financials";
import { Prisma } from "@prisma/client";
import { StockLogType } from "@/features/inventory/services/StockService";

// Local Enum Overrides (Hard Fix for Prisma Stale-ness on Windows)
import { InvoiceRepository } from "../repositories/InvoiceRepository";
import { validateData } from "@/lib/validation";
import { invoiceSchema } from "../validators/invoiceSchema";
import { serializePrisma } from "@/utils/serialization";
import { db } from "@/db/prisma/client";
import { recordAuditLog } from "@/lib/audit";
import { StockService } from "@/features/inventory/services/StockService";
import { FinanceService } from "./FinanceService";
import { AllocationService } from "./AllocationService";
import { calculateInvoiceStatus } from "@/utils/financial-status";

export type AccountType = 'CASH' | 'BANK' | 'CLIENT' | 'SUPPLIER' | 'EXPENSE' | 'PURCHASE' | 'REVENUE' | 'LOAN' | 'ADVANCE' | 'EQUITY';
export const AccountType = {
  CASH: 'CASH' as AccountType,
  BANK: 'BANK' as AccountType,
  CLIENT: 'CLIENT' as AccountType,
  SUPPLIER: 'SUPPLIER' as AccountType,
  EXPENSE: 'EXPENSE' as AccountType,
  PURCHASE: 'PURCHASE' as AccountType,
  REVENUE: 'REVENUE' as AccountType,
  LOAN: 'LOAN' as AccountType,
  ADVANCE: 'ADVANCE' as AccountType,
  EQUITY: 'EQUITY' as AccountType,
};
import { roundTo2 } from "@/utils/financial";

const invoiceRepo = new InvoiceRepository();

export class InvoiceService {
  async createInvoice(userId: string, rawData: any) {
    // 1. Validation
    const input = await validateData(invoiceSchema, rawData);
    const validatedData = { ...input, ...pricedBill(input) };
    if (validatedData.grandTotal !== input.grandTotal || validatedData.taxTotal !== input.taxTotal ||
        validatedData.subTotal !== input.subTotal) throw new Error("Invoice totals changed. Review the items and freight before saving.");
    const dbAny = db as any;

    return await dbAny.$transaction(async (tx: any) => {
      // 2. Sequence Generation
      const lastSequence = await tx.invoice.findFirst({
        where: { sequenceNumber: { gt: 0 } },
        orderBy: { sequenceNumber: 'desc' },
        select: { sequenceNumber: true },
      });
      
      const nextSequence = (lastSequence?.sequenceNumber || 0) + 1;
      
      let invoiceNo = validatedData.invoiceNo;
      if (!invoiceNo) {
        const settings = await tx.companySetting.findFirst();
        const prefix = settings?.invoicePrefix || "B2B";
        
        // Indian FY runs April 1 -> March 31
        const docDate = new Date(validatedData.date || new Date());
        const year = docDate.getUTCFullYear();
        const month = docDate.getUTCMonth(); // 0-indexed; March = 2, April = 3
        const fyStartYear = month >= 3 ? year : year - 1;
        const fyEndYear = fyStartYear + 1;
        const fy = `${String(fyStartYear).slice(-2)}-${String(fyEndYear).slice(-2)}`;

        // Find all existing invoices in this financial year to determine highest sequence
        const existingInvoices = await tx.invoice.findMany({
          where: {
            invoiceNo: {
              contains: fy
            }
          },
          select: { invoiceNo: true }
        });

        let maxSeq = 0;
        for (const inv of existingInvoices) {
          const match = inv.invoiceNo.match(/(?:JE[\/\-][A-Za-z0-9]+[\/\-]|\/)(\d+)(?:[\/\-]|$)/i);
          if (match && match[1]) {
            const num = parseInt(match[1], 10);
            if (!isNaN(num) && num > maxSeq) {
              maxSeq = num;
            }
          }
        }

        let nextSeqNum = maxSeq + 1;
        while (true) {
          const seqStr = String(nextSeqNum).padStart(2, '0');
          const candidateNo = `JE/${prefix}/${seqStr}/${fy}`;
          const exists = await tx.invoice.findFirst({
            where: { invoiceNo: candidateNo }
          });
          if (!exists) {
            invoiceNo = candidateNo;
            break;
          }
          nextSeqNum++;
        }
      }

      // 3. Persistence
      const invoice = await tx.invoice.create({
        data: {
          createdById: userId,
          clientId: validatedData.clientId,
          sequenceNumber: nextSequence,
          invoiceNo: invoiceNo,
          date: new Date(validatedData.date),
          gstType: validatedData.gstType,
          subTotal: roundTo2(validatedData.subTotal),
          taxTotal: roundTo2(validatedData.taxTotal),
          grandTotal: roundTo2(validatedData.grandTotal),
          ewayBill: validatedData.ewayBill,
          ewayBillUrl: validatedData.ewayBillUrl,
          vehicleNo: validatedData.vehicleNo,
          dispatchedThrough: validatedData.dispatchedThrough,
          isFreightCollect: validatedData.isFreightCollect,
          freightAmount: roundTo2(validatedData.freightAmount ?? 0),
          freightTaxPercent: roundTo2(validatedData.freightTaxPercent ?? 0),

          // Address snapshots
          billingName: validatedData.billingAddress?.name,
          billingAddress1: validatedData.billingAddress?.address1,
          billingAddress2: validatedData.billingAddress?.address2,
          billingState: validatedData.billingAddress?.state,
          billingPinCode: validatedData.billingAddress?.pinCode,
          billingPhone: validatedData.billingAddress?.phone,
          billingGst: validatedData.billingAddress?.gst,
          shippingSameAsBilling: validatedData.shippingSameAsBilling,
          shippingName: validatedData.shippingSameAsBilling ? validatedData.billingAddress?.name : validatedData.shippingAddress?.name,
          shippingAddress1: validatedData.shippingSameAsBilling ? validatedData.billingAddress?.address1 : validatedData.shippingAddress?.address1,
          shippingAddress2: validatedData.shippingSameAsBilling ? validatedData.billingAddress?.address2 : validatedData.shippingAddress?.address2,
          shippingState: validatedData.shippingSameAsBilling ? validatedData.billingAddress?.state : validatedData.shippingAddress?.state,
          shippingPinCode: validatedData.shippingSameAsBilling ? validatedData.billingAddress?.pinCode : validatedData.shippingAddress?.pinCode,

          isFinalized: true, // Auto-finalize for now unless it's a quote conversion
          lineItems: {
            create: validatedData.items.map((item: any) => ({
              product: item.productId ? { connect: { id: item.productId } } : undefined,
              description: item.description,
              hsn: item.hsn,
              qty: item.qty,
              rate: roundTo2(item.rate),
              taxPercent: roundTo2(item.taxPercent),
              taxAmount: roundTo2(item.taxAmount),
              unit: item.unit ?? "",
              pkgCount: item.pkgCount || 0,
              pkgType: item.pkgType ?? "",
              qtyPerBox: item.qtyPerBox || 0,
              totalAmount: roundTo2(item.totalAmount)
            }))
          }
        } as any
      });

      // 4. Record Double-Entry in Ledger
      await FinanceService.postSale(tx, invoice);

      // 5. Consume any unallocated advance payments via Allocation Engine
      await AllocationService.consumeClientAdvance(tx, invoice.clientId, invoice.id);
      await AllocationService.syncDocumentStatus(tx, invoice.id, 'INVOICE');

      // 6. Hardened Audit Log
      await recordAuditLog(tx, {
        userId,
        action: "INVOICE_CREATED",
        entityType: "Invoice",
        entityId: invoice.id,
        newValue: {
          invoiceNo,
          grandTotal: invoice.grandTotal,
          clientId: invoice.clientId
        },
        changes: {
          after: { invoiceNo, grandTotal: invoice.grandTotal }
        }
      });

      // 5. Stock Movement
      for (const item of validatedData.items) {
        if (item.productId) {
          await StockService.recordChange({
            productId: item.productId,
            type: StockLogType.REMOVE,
            quantityChange: -Number(item.qty),
            referenceId: invoice.id,
            notes: `Invoice ${invoiceNo} Created`,
            tx
          });
        }
      }

      return serializePrisma(invoice);
    }, { 
        timeout: 60000,
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable 
    });


  }

  async getInvoices(params: { page?: number; take?: number } = {}) {
    const { page = 1, take = 50 } = params;
    const skip = (page - 1) * take;

    const invoices = await (db.invoice as any).findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        invoiceNo: true,
        date: true,
        grandTotal: true,
        isFinalized: true,
        status: true,
        client: { select: { name: true } },
        allocations: { select: { amount: true } }
      },
      orderBy: { date: 'desc' },
      take,
      skip,
    });


    const transformed = invoices.map((inv: any) => ({
        ...inv,
        status: inv.status === "CANCELLED" ? "CANCELLED" : calculateInvoiceStatus({
            grandTotal: inv.grandTotal,
            isFinalized: inv.isFinalized,
            allocations: inv.allocations
        })
    }));

    return serializePrisma(transformed);
  }


  async updateInvoice(invoiceId: string, userId: string, rawData: any) {
    const input = await validateData(invoiceSchema, rawData);
    const validatedData = { ...input, ...pricedBill(input) };
    if (validatedData.grandTotal !== input.grandTotal || validatedData.taxTotal !== input.taxTotal ||
        validatedData.subTotal !== input.subTotal) throw new Error("Invoice totals changed. Review the items and freight before saving.");
    
    return await db.$transaction(async (tx: Prisma.TransactionClient) => {
      const oldInvoice = await tx.invoice.findUnique({
        where: { id: invoiceId, deletedAt: null },
        include: { lineItems: true, allocations: { select: { amount: true } } }
      });
      if (!oldInvoice) throw new Error("Invoice not found");
      const paid = roundTo2(oldInvoice.allocations.reduce((sum, a) => sum + Number(a.amount), 0));
      if (oldInvoice.status === "PAID" || oldInvoice.status === "CANCELLED") {
        throw new Error("Paid or cancelled invoices cannot be edited.");
      }
      if (paid > validatedData.grandTotal || (paid > 0 && oldInvoice.clientId !== validatedData.clientId)) {
        throw new Error("Review allocated payments before changing the customer or reducing the invoice below the amount paid.");
      }

      // 2. REVERSAL PHASE: Void old ledger entries to prevent balance leakage
      await (tx as any).ledgerEntry.deleteMany({
        where: { referenceId: invoiceId, referenceType: 'INVOICE' }
      });

      // 3. RECORDING PHASE: Update the Invoice record
      const invoice = await invoiceRepo.updateWithItems(invoiceId, {
        date: new Date(validatedData.date),
        gstType: validatedData.gstType,
        subTotal: roundTo2(validatedData.subTotal),
        taxTotal: roundTo2(validatedData.taxTotal),
        grandTotal: roundTo2(validatedData.grandTotal),
        ewayBill: validatedData.ewayBill,
        ewayBillUrl: validatedData.ewayBillUrl,
        vehicleNo: validatedData.vehicleNo,
        invoiceNo: validatedData.invoiceNo,
        dispatchedThrough: validatedData.dispatchedThrough,
        isFreightCollect: validatedData.isFreightCollect,
        freightAmount: roundTo2(validatedData.freightAmount ?? 0),
        freightTaxPercent: roundTo2(validatedData.freightTaxPercent ?? 0),
        client: { connect: { id: validatedData.clientId } },
        billingName: validatedData.billingAddress?.name,
        billingAddress1: validatedData.billingAddress?.address1,
        billingAddress2: validatedData.billingAddress?.address2,
        billingState: validatedData.billingAddress?.state,
        billingPinCode: validatedData.billingAddress?.pinCode,
        billingPhone: validatedData.billingAddress?.phone,
        billingGst: validatedData.billingAddress?.gst,
        shippingSameAsBilling: validatedData.shippingSameAsBilling,
        shippingName: validatedData.shippingSameAsBilling ? validatedData.billingAddress?.name : validatedData.shippingAddress?.name,
        shippingAddress1: validatedData.shippingSameAsBilling ? validatedData.billingAddress?.address1 : validatedData.shippingAddress?.address1,
        shippingAddress2: validatedData.shippingSameAsBilling ? validatedData.billingAddress?.address2 : validatedData.shippingAddress?.address2,
        shippingState: validatedData.shippingSameAsBilling ? validatedData.billingAddress?.state : validatedData.shippingAddress?.state,
        shippingPinCode: validatedData.shippingSameAsBilling ? validatedData.billingAddress?.pinCode : validatedData.shippingAddress?.pinCode,
        lineItems: validatedData.items.map((item: any) => ({
          product: item.productId ? { connect: { id: item.productId } } : undefined,
          description: item.description,
          hsn: item.hsn,
          qty: item.qty,
          rate: roundTo2(item.rate),
          taxPercent: roundTo2(item.taxPercent),
          taxAmount: roundTo2(item.taxAmount),
          unit: item.unit ?? "",
          pkgCount: item.pkgCount || 0,
          pkgType: item.pkgType ?? "",
          qtyPerBox: item.qtyPerBox || 0,
          totalAmount: roundTo2(item.totalAmount)
        }))
      }, tx);

      // 4. LEDGER PHASE: Record new double-entry records
      await FinanceService.postSale(tx, invoice);

      // 5. ALLOCATION PHASE: Recalculate settlement standing
      // Trigger a re-sync of the status based on existing allocations + any new advances
      await AllocationService.consumeClientAdvance(tx, invoice.clientId, invoice.id);
      await AllocationService.syncDocumentStatus(tx, invoice.id, 'INVOICE');

      // 6. STOCK PHASE: Optimized Net Change Adjustment
      const stockChanges = new Map<string, number>();
      
      // Calculate reversals
      if (oldInvoice) {
        for (const item of (oldInvoice as any).lineItems) {
            if (item.productId) {
                stockChanges.set(item.productId, (stockChanges.get(item.productId) || 0) + Number(item.qty));
            }
        }
      }
      
      // Calculate new levels
      for (const item of validatedData.items) {
        if (item.productId) {
            stockChanges.set(item.productId, (stockChanges.get(item.productId) || 0) - Number(item.qty));
        }
      }

      // Record only non-zero net changes
      for (const [productId, netChange] of stockChanges.entries()) {
        if (Math.abs(netChange) > 0.0001) {
            await StockService.recordChange({
                productId,
                type: netChange > 0 ? StockLogType.ADD : StockLogType.REMOVE,
                quantityChange: netChange,
                referenceId: invoiceId,
                notes: `Invoice ${invoice.invoiceNo} Updated (Net Adjustment)`,
                tx
            });
        }
      }

      // 7. AUDIT PHASE: Track detailed JSON changes
      await recordAuditLog(tx, {
        userId,
        action: "INVOICE_UPDATED",
        entityType: "Invoice",
        entityId: invoice.id,
        changes: {
            before: { grandTotal: oldInvoice.grandTotal, clientId: oldInvoice.clientId },
            after: { grandTotal: invoice.grandTotal, clientId: invoice.clientId }
        }
      });

      return serializePrisma(invoice);
    }, { 
        timeout: 60000,
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable 
    });


  }


  async softDeleteInvoice(invoiceId: string, userId: string) {
    return db.$transaction(async tx => {
      const existing = await tx.invoice.findUnique({
        where: { id: invoiceId, deletedAt: null },
        include: { lineItems: true, _count: { select: { allocations: true } } }
      });
      if (!existing) throw new Error("Invoice is missing or already in trash.");
      if (existing._count.allocations) throw new Error("Reverse allocated payments before trashing this invoice.");
      // Keep the unique issued number and internal sequence reserved while recoverable.
      const invoice = await tx.invoice.update({
        where: { id: invoiceId, deletedAt: null }, data: { deletedAt: new Date() }
      });
      await tx.ledgerEntry.deleteMany({ where: { referenceId: invoiceId, referenceType: "INVOICE" } });
      for (const item of existing.lineItems) {
        if (item.productId) await StockService.recordChange({
          productId: item.productId, type: StockLogType.ADD, quantityChange: Number(item.qty),
          referenceId: invoiceId, notes: "Trashed invoice " + invoice.invoiceNo, tx
        });
      }
      await recordAuditLog(tx, {
        userId, action: "INVOICE_TRASHED", entityType: "Invoice", entityId: invoiceId,
        details: { invoiceNo: invoice.invoiceNo }
      });
      return serializePrisma(invoice);
    }, { timeout: 30000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async restoreInvoice(invoiceId: string, userId: string) {
    return db.$transaction(async tx => {
      const existing = await tx.invoice.findUnique({ where: { id: invoiceId, deletedAt: { not: null } } });
      if (!existing) throw new Error("Only a trashed invoice can be restored.");
      // Older deletions replaced the sequence with a negative Unix timestamp.
      let sequenceNumber = existing.sequenceNumber;
      let invoiceNo = existing.invoiceNo;
      if (sequenceNumber < 0) {
        invoiceNo = invoiceNo.replace(/-DEL-\d+$/, "");
        const latest = await tx.invoice.aggregate({ where: { sequenceNumber: { gt: 0 } }, _max: { sequenceNumber: true } });
        sequenceNumber = (latest._max.sequenceNumber ?? 0) + 1;
      }
      const invoice = await tx.invoice.update({
        where: { id: invoiceId, deletedAt: { not: null } },
        data: { deletedAt: null, invoiceNo, sequenceNumber },
        include: { lineItems: true }
      });
      await FinanceService.postSale(tx, invoice);
      await AllocationService.consumeClientAdvance(tx, invoice.clientId, invoiceId);
      for (const item of invoice.lineItems) {
        if (item.productId) await StockService.recordChange({
          productId: item.productId, type: StockLogType.REMOVE, quantityChange: -Number(item.qty),
          referenceId: invoiceId, notes: "Restored invoice " + invoiceNo, tx
        });
      }
      await recordAuditLog(tx, {
        userId, action: "INVOICE_RESTORED", entityType: "Invoice", entityId: invoiceId,
        details: { invoiceNo }
      });
      return serializePrisma(invoice);
    }, { timeout: 30000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async permanentlyDeleteInvoice(invoiceId: string, userId: string) {
    return db.$transaction(async tx => {
      const invoice = await tx.invoice.delete({
        where: { id: invoiceId, deletedAt: { not: null }, allocations: { none: {} }, payments: { none: {} } }
      });
      await recordAuditLog(tx, {
        userId, action: "INVOICE_PERMANENTLY_DELETED", entityType: "Invoice", entityId: invoiceId,
        details: { invoiceNo: invoice.invoiceNo }
      });
      return invoice;
    });
  }
}
