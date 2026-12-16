import { db } from "@/db/prisma/client";
import { serializePrisma } from "@/utils/serialization";
import { FinanceService } from "./FinanceService";
import { AllocationService } from "./AllocationService";
import { Prisma } from "@prisma/client";
import { roundTo2 } from "@/utils/financial";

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

// Local Enum Overrides (Hard Fix for Prisma Stale-ness on Windows)
export type PaymentMethod = 'CASH' | 'CHEQUE' | 'BANK_TRANSFER' | 'UPI' | 'OTHER';
export const PaymentMethod = {
  CASH: 'CASH' as const,
  CHEQUE: 'CHEQUE' as const,
  BANK_TRANSFER: 'BANK_TRANSFER' as const,
  UPI: 'UPI' as const,
  OTHER: 'OTHER' as const,
};

export class PaymentService {
  /**
   * Records a new payment (Received from Client or Made to Supplier).
   */
  static async recordPayment(data: {
    partyId: string;
    partyType: 'CLIENT' | 'SUPPLIER';
    invoiceId?: string | null;
    purchaseId?: string | null;
    amount: number;
    paidAt: Date;
    method: PaymentMethod;
    reference?: string | null;
    notes?: string | null;
    recordedBy?: string | null;
  }) {
    if (!Number.isFinite(data.amount) || roundTo2(data.amount) <= 0 || Math.abs(roundTo2(data.amount) - data.amount) > 1e-8) {
      throw new Error("Enter a positive payment with up to two decimal places.");
    }
    if (data.invoiceId != null && (typeof data.invoiceId !== "string" || !data.invoiceId.trim())) {
      throw new Error("Invalid invoice selection.");
    }
    if (!["CLIENT", "SUPPLIER"].includes(data.partyType) || !data.partyId ||
        (data.purchaseId != null && (data.partyType !== "SUPPLIER" || typeof data.purchaseId !== "string" || !data.purchaseId.trim()))) {
      throw new Error("Invalid payment party or purchase.");
    }
    data = { ...data, amount: roundTo2(data.amount) };
    if (data.invoiceId && data.partyType !== "CLIENT") throw new Error("An invoice requires a client payment.");

    return await db.$transaction(async (tx: Prisma.TransactionClient) => {
      // 1. Resolve Accounts
      const partyAccount = await FinanceService.getPartyAccount(data.partyId, data.partyType, tx);
      const liquidityAccount = data.method === 'CASH'
        ? await FinanceService.getSystemAccount(AccountType.CASH, tx)
        : await FinanceService.getSystemAccount(AccountType.BANK, tx);

      if (!partyAccount || !liquidityAccount) {
        throw new Error("Financial accounts not properly initialized for this entity.");
      }

      // 2. Safety Check for Outgoing Payments (to Suppliers)
      if (data.partyType === 'SUPPLIER') {
        const guard = await FinanceService.validateAccountBalance(liquidityAccount.id, data.amount, tx);
        if (guard.level === 'BLOCK') throw new Error(guard.message);
      }

      // 3. Create the payment record
      const payment = await (tx as any).payment.create({
        data: {
          clientId: data.partyType === 'CLIENT' ? data.partyId : undefined,
          vendorId: data.partyType === "SUPPLIER" ? data.partyId : undefined,
          invoiceId: data.invoiceId ?? undefined,
          purchaseId: data.purchaseId ?? undefined,
          amount: roundTo2(data.amount),
          paidAt: data.paidAt,
          method: data.method,
          reference: data.reference ?? undefined,
          notes: data.notes ?? undefined,
          recordedBy: data.recordedBy ?? undefined,
        },
        select: {
          id: true,
          clientId: true,
          invoiceId: true,
          purchaseId: true,
          amount: true,
          paidAt: true,
          method: true,
          reference: true,
          notes: true,
          recordedBy: true,
          createdAt: true,
          vendorId: true,
        }
      });



      // 4. Record Double-Entry in Ledger
      const isClient = data.partyType === 'CLIENT';
      await FinanceService.recordTransaction(tx as any, {
        debitAccountId: isClient ? liquidityAccount.id : partyAccount.id,
        creditAccountId: isClient ? partyAccount.id : liquidityAccount.id,
        amount: data.amount,
        referenceType: 'PAYMENT',
        referenceId: payment.id,
        description: `${isClient ? 'Payment Received' : 'Payment Made'} via ${data.method}${data.reference ? ' (Ref: ' + data.reference + ')' : ''}`,
        date: data.paidAt,
      });

      // A direct advance remains available until an invoice consumes it.
      if (isClient && data.invoiceId) {
        await AllocationService.allocateClientPayment(tx, payment.id, data.partyId, data.amount, data.invoiceId);
      }

      if (!isClient && data.purchaseId) {
        const liability = await tx.ledgerEntry.aggregate({
          where: { referenceType: "PURCHASE", referenceId: data.purchaseId, creditAccountId: partyAccount.id },
          _sum: { amount: true }
        });
        const reversed = await tx.ledgerEntry.aggregate({
          where: { referenceType: "PURCHASE", referenceId: data.purchaseId, debitAccountId: partyAccount.id },
          _sum: { amount: true }
        });
        if (roundTo2(Number(liability._sum.amount) - Number(reversed._sum.amount)) < data.amount) {
          throw new Error("No matching supplier payable. Check whether this was a cash purchase.");
        }
        await AllocationService.allocateVendorPayment(tx, payment.id, data.partyId, data.amount, data.purchaseId);
      }

      // 6. Audit Log
      await (tx as any).auditLog.create({
        data: {
          userId: data.recordedBy ?? null,
          action: isClient ? "PAYMENT_RECEIVED" : "PAYMENT_MADE",
          entityType: "Payment",
          entityId: payment.id,
          newValue: {
            amount: data.amount,
            method: data.method,
            partyId: data.partyId,
          },
        }
      });

      return serializePrisma(payment);
    }, {
      timeout: 60000,
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
  }

  /**
   * Fetches all payments with related details.
   */
  static async editPayment(id: string, changes: {
    amount?: number; method?: PaymentMethod; reference?: string; notes?: string; paidAt?: string;
  }, userId: string) {
    return db.$transaction(async tx => {
      const old = await tx.payment.findUniqueOrThrow({ where: { id, deletedAt: null }, include: { allocations: true } });
      const amount = changes.amount ?? Number(old.amount);
      const method = changes.method ?? old.method;
      const paidAt = changes.paidAt ? new Date(changes.paidAt) : old.paidAt;
      if (!Number.isFinite(amount) || amount <= 0 || amount !== roundTo2(amount)) throw new Error("Invalid payment amount.");
      if (!!old.vendorId === !!old.clientId) throw new Error("Review payment ownership before editing.");
      const entries = await tx.ledgerEntry.findMany({ where: { referenceType: "PAYMENT", referenceId: id }, select: { id: true } });
      if (entries.length !== 1) throw new Error("Review missing or duplicate payment postings before editing.");
      if (amount !== Number(old.amount)) {
        if (old.allocations.some(a => old.clientId ? !old.invoiceId || a.invoiceId !== old.invoiceId : !old.purchaseId || a.purchaseId !== old.purchaseId)) {
          throw new Error("Review split or advance allocations before changing the payment amount.");
        }
        await AllocationService.reverseAllocations(tx, id);
      }
      const payment = await tx.payment.update({ where: { id }, data: {
        amount, method, paidAt, reference: changes.reference, notes: changes.notes
      } });
      const party = await FinanceService.getPartyAccount(old.clientId || old.vendorId!, old.clientId ? "CLIENT" : "SUPPLIER", tx);
      const liquid = await FinanceService.getSystemAccount(method === "CASH" ? "CASH" : "BANK", tx);
      if (!party || !liquid) throw new Error("Missing payment accounts.");
      await tx.ledgerEntry.delete({ where: { id: entries[0].id } });
      if (old.vendorId) {
        const guard = await FinanceService.validateAccountBalance(liquid.id, amount, tx);
        if (!guard.safe && guard.level === "BLOCK") throw new Error(guard.message);
      }
      await FinanceService.recordTransaction(tx, {
        debitAccountId: old.clientId ? liquid.id : party.id, creditAccountId: old.clientId ? party.id : liquid.id,
        amount, date: paidAt, referenceType: "PAYMENT", referenceId: id, description: "Edited payment via " + method
      });
      if (amount !== Number(old.amount)) {
        if (old.invoiceId && old.clientId) await AllocationService.allocateClientPayment(tx, id, old.clientId, amount, old.invoiceId);
        if (old.purchaseId && old.vendorId) await AllocationService.allocateVendorPayment(tx, id, old.vendorId, amount, old.purchaseId);
      }
      await tx.auditLog.create({ data: { userId, action: "PAYMENT_UPDATED", entityType: "Payment", entityId: id,
        oldValue: { amount: Number(old.amount), method: old.method }, newValue: { amount, method } } });
      return payment;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  static async getAllPayments() {
    const payments = await (db.payment as any).findMany({
      where: { deletedAt: null },
      orderBy: { paidAt: "desc" },
      select: {
        id: true,
        clientId: true,
        invoiceId: true,
        purchaseId: true,
        amount: true,
        paidAt: true,
        method: true,
        reference: true,
        notes: true,
        recordedBy: true,
        createdAt: true,
        vendorId: true,
        client: { select: { name: true } },
        invoice: { select: { invoiceNo: true } },
        purchase: { select: { purchaseNo: true } },
        vendor: { select: { name: true } },
      },
    });
    return serializePrisma(payments);
  }


}