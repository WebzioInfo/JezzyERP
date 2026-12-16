import { PurchaseRepository } from "../repositories/PurchaseRepository";
import { db } from "@/db/prisma/client";
import { Prisma } from "@prisma/client";
import { StockService, StockLogType } from "@/features/inventory/services/StockService";
import { serializePrisma } from "@/utils/serialization";
import { FinanceService, AccountType } from "@/features/billing/services/FinanceService";

const purchaseRepo = new PurchaseRepository();

export class PurchaseService {
  async getAllPurchases() {
    const purchases = await purchaseRepo.model.findMany({
      where: { deletedAt: null },
      include: { vendor: true },
      orderBy: { date: 'desc' }
    });
    return serializePrisma(purchases);
  }

  async getPurchaseById(id: string) {
    const purchase = await purchaseRepo.findWithItems(id);
    return serializePrisma(purchase);
  }

  /**
   * Updates an existing purchase.
   * This reverses previous stock/finance effects and applies new ones.
   */
  async updatePurchase(id: string, userId: string, data: any) {
    const { items, grandTotal, paymentMethod, ...purchaseData } = data;

    return await db.$transaction(async (tx: Prisma.TransactionClient) => {
      // 1. Fetch existing record for reversal
      const existing = await tx.purchase.findUnique({
        where: { id },
        include: { lineItems: true, allocations: true }
      });
      if (existing?.allocations.length) throw new Error("Review supplier payments before editing this purchase.");
      if (!existing || existing.deletedAt) throw new Error("Purchase record not found for update.");

      // 2. Reverse Previous Stock
      for (const item of existing.lineItems) {
        if (item.productId) {
          await StockService.recordChange({
            productId: item.productId,
            type: StockLogType.REMOVE,
            quantityChange: -Number(item.qty),
            referenceId: id,
            notes: `Purchase ${existing.purchaseNo} Edit Reversal`,
            tx
          });
        }
      }

      // 3. Reverse Previous Ledger Entries
      const oldEntries = await (tx as any).ledgerEntry.findMany({
        where: { referenceType: 'PURCHASE', referenceId: id }
      });
      for (const entry of oldEntries) {
        await FinanceService.reverseTransaction(tx as any, entry.id, "Purchase Edit Reversal");
      }

      // 4. Resolve New Financial Accounts
      const vendorAccount = await FinanceService.getPartyAccount(data.vendorId, 'SUPPLIER', tx);
      const purchaseSystemAccount = await FinanceService.getSystemAccount(AccountType.PURCHASE, tx);
      if (!vendorAccount || !purchaseSystemAccount) throw new Error("Financial setup incomplete.");

      let sourceAccount = null;
      const isCashPurchase = paymentMethod && paymentMethod !== 'CREDIT';
      if (isCashPurchase) {
        sourceAccount = paymentMethod === 'CASH'
          ? await FinanceService.getSystemAccount(AccountType.CASH, tx)
          : await FinanceService.getSystemAccount(AccountType.BANK, tx);
        if (!sourceAccount) throw new Error("Liquidity account not found.");
      }

      // 5. Update Purchase Record & Items
      // Delete old items first
      await tx.purchaseLineItem.deleteMany({ where: { purchaseId: id } });

      const updated = await tx.purchase.update({
        where: { id },
        data: {
          ...purchaseData,
          status: isCashPurchase ? "PAID" : "RECEIVED",
          grandTotal: Math.round(Number(grandTotal)),
          lineItems: {
            create: items.map((item: any) => ({
              product: item.productId ? { connect: { id: item.productId } } : undefined,
              description: item.description,
              qty: item.qty,
              rate: item.rate,
              taxPercent: item.taxPercent,
              taxAmount: item.taxAmount,
              totalAmount: item.totalAmount,
              hsn: item.hsn,
              unit: item.unit ?? "",
              pkgCount: item.pkgCount || 0,
              pkgType: item.pkgType ?? "",
            }))
          }
        },
        include: { lineItems: true }
      });

      // 6. Record New Ledger Transaction
      await FinanceService.recordTransaction(tx as any, {
        debitAccountId: purchaseSystemAccount.id,
        creditAccountId: isCashPurchase && sourceAccount ? sourceAccount.id : vendorAccount.id,
        amount: Number(grandTotal),
        referenceType: 'PURCHASE',
        referenceId: updated.id,
        description: `Purchase Update: ${updated.purchaseNo} from ${data.vendorName || 'Supplier'}`,
        date: new Date(data.date),
      });

      // 7. Apply New Stock
      for (const item of updated.lineItems) {
        if (item.productId) {
          await StockService.recordChange({
            productId: item.productId,
            type: StockLogType.ADD,
            quantityChange: Number(item.qty),
            referenceId: updated.id,
            notes: `Purchase ${updated.purchaseNo} Updated`,
            tx
          });
        }
      }

      return serializePrisma(updated);
    }, { timeout: 45000 });
  }

  async createPurchase(userId: string, data: any) {
    const { items, grandTotal, paymentMethod, ...purchaseData } = data;

    return await db.$transaction(async (tx: Prisma.TransactionClient) => {
      // 1. Financial Resolution
      const vendorAccount = await FinanceService.getPartyAccount(data.vendorId, 'SUPPLIER', tx);
      const purchaseSystemAccount = await FinanceService.getSystemAccount(AccountType.PURCHASE, tx);

      if (!vendorAccount || !purchaseSystemAccount) {
        throw new Error("Financial setup incomplete: Supplier or Purchase accounts missing.");
      }

      let sourceAccount = null;
      const isCashPurchase = paymentMethod && paymentMethod !== 'CREDIT';

      if (isCashPurchase) {
        sourceAccount = paymentMethod === 'CASH'
          ? await FinanceService.getSystemAccount(AccountType.CASH, tx)
          : await FinanceService.getSystemAccount(AccountType.BANK, tx);

        if (!sourceAccount) throw new Error("Liquidity account not found for payment method.");

        // 2. Balance Guard (Level 2 Safety)
        const guard = await FinanceService.validateAccountBalance(sourceAccount.id, Number(grandTotal));
        if (guard.level === 'BLOCK') throw new Error(guard.message);
      }

      // 3. Sequence Generation
      const now = new Date();
      const month = now.getMonth();
      const year = now.getFullYear();
      const fyStartYear = month >= 3 ? year : year - 1;
      const fyEndYear = fyStartYear + 1;
      const fyStr = `${String(fyStartYear).slice(-2)}-${String(fyEndYear).slice(-2)}`;

      const lastPurchase = await tx.purchase.findFirst({
        where: { sequenceNumber: { gt: 0 } },
        orderBy: { sequenceNumber: 'desc' },
        select: { sequenceNumber: true }
      });
      const nextSequence = (lastPurchase?.sequenceNumber || 0) + 1;

      const existingPurchases = await tx.purchase.findMany({
        where: {
          purchaseNo: {
            contains: fyStr
          }
        },
        select: { purchaseNo: true }
      });

      let maxSeq = 0;
      for (const p of existingPurchases) {
        const match = p.purchaseNo.match(/(?:JE[\/\-]PUR[\/\-]|\/)(\d+)(?:[\/\-]|$)/i);
        if (match && match[1]) {
          const num = parseInt(match[1], 10);
          if (!isNaN(num) && num > maxSeq) {
            maxSeq = num;
          }
        }
      }

      let nextSeqNum = maxSeq + 1;
      let purchaseNo = "";
      while (true) {
        const candidateNo = `JE/PUR/${String(nextSeqNum).padStart(2, '0')}/${fyStr}`;
        const exists = await tx.purchase.findFirst({
          where: { purchaseNo: candidateNo }
        });
        if (!exists) {
          purchaseNo = candidateNo;
          break;
        }
        nextSeqNum++;
      }

      // 4. Create Purchase Record
      const purchase = await tx.purchase.create({
        data: {
          ...purchaseData,
          status: isCashPurchase ? "PAID" : "RECEIVED",
          grandTotal: Math.round(Number(grandTotal)),
          purchaseNo,
          sequenceNumber: nextSequence,
          createdById: userId,
          isFreightCollect: data.isFreightCollect || false,
          freightAmount: data.freightAmount || 0,
          freightTaxPercent: data.freightTaxPercent || 0,
          lineItems: {
            create: items.map((item: any) => ({
              product: item.productId ? { connect: { id: item.productId } } : undefined,
              description: item.description,
              qty: item.qty,
              rate: item.rate,
              taxPercent: item.taxPercent,
              taxAmount: item.taxAmount,
              totalAmount: item.totalAmount,
              hsn: item.hsn,
              unit: item.unit ?? "",
              pkgCount: item.pkgCount || 0,
              pkgType: item.pkgType ?? "",
            }))
          }
        },
        include: { lineItems: true }
      });

      // 5. Record Double-Entry Ledger Transaction
      // Debit Purchase (Expense Up)
      // Credit Cash/Bank (if Cash) OR Credit Vendor (if Credit/Liability Up)
      await FinanceService.recordTransaction(tx as any, {
          debitAccountId: purchaseSystemAccount.id,
          creditAccountId: isCashPurchase && sourceAccount ? sourceAccount.id : vendorAccount.id,
          amount: Number(grandTotal),
          referenceType: 'PURCHASE',
          referenceId: purchase.id,
          description: `Inventory Purchase ${purchaseNo} from ${data.vendorName || 'Supplier'}`,
          date: new Date(data.date),
      });

      // 6. Update Stock (Inward)
      for (const item of purchase.lineItems) {
        if (item.productId) {
          await StockService.recordChange({
            productId: item.productId,
            type: StockLogType.ADD,
            quantityChange: Number(item.qty),
            referenceId: purchase.id,
            notes: `Purchase ${purchase.purchaseNo} Recorded`,
            tx
          });
        }
      }

      return serializePrisma(purchase);
    }, { 
        timeout: 45000,
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable
    });
  }

  async deletePurchase(id: string) {
    return await db.$transaction(async (tx: Prisma.TransactionClient) => {
        const fullPurchase = await tx.purchase.findUnique({
            where: { id },
            include: { lineItems: true, allocations: true }
        });

        if (fullPurchase?.allocations.length) throw new Error("Review supplier payments before deleting this purchase.");
        if (!fullPurchase || fullPurchase.deletedAt) throw new Error("Purchase not found");

        // 1. Reverse Stock
        for (const item of fullPurchase.lineItems) {
            if (item.productId) {
                await StockService.recordChange({
                    productId: item.productId,
                    type: StockLogType.REMOVE,
                    quantityChange: -Number(item.qty),
                    referenceId: id,
                    notes: `Purchase ${fullPurchase.purchaseNo} Deleted (Stock Reversed)`,
                    tx
                });
            }
        }

        // 2. Reverse Ledger Entries
        const entries = await (tx as any).ledgerEntry.findMany({
            where: { referenceType: 'PURCHASE', referenceId: id }
        });
        for (const entry of entries) {
            await FinanceService.reverseTransaction(tx as any, entry.id, "Purchase Deleted");
        }

        // 3. Soft Delete Purchase
        return await tx.purchase.update({
            where: { id, deletedAt: null, allocations: { none: {} } },
            data: { deletedAt: new Date() }
        });
    }, { timeout: 30000 });
  }

  async restorePurchase(id: string, _userId: string) {
    return await db.$transaction(async (tx: Prisma.TransactionClient) => {
        const purchase = await tx.purchase.update({
            where: { id, deletedAt: { not: null } },
            data: { deletedAt: null }
        });

        const fullPurchase = await tx.purchase.findUnique({
            where: { id },
            include: { lineItems: true }
        });

        if (fullPurchase) {
            // 1. Restore Stock
            for (const item of fullPurchase.lineItems) {
                if (item.productId) {
                    await StockService.recordChange({
                        productId: item.productId,
                        type: StockLogType.ADD,
                        quantityChange: Number(item.qty),
                        referenceId: id,
                        notes: `Purchase ${fullPurchase.purchaseNo} Restored`,
                        tx
                    });
                }
            }

            const reversals = await tx.ledgerEntry.findMany({
                where: { referenceType: "PURCHASE", referenceId: id, description: { endsWith: "(Purchase Deleted)" } },
                select: { id: true }
            });
            if (!reversals.length) throw new Error("Missing purchase reversal. Reconcile this purchase before restoring.");
            await tx.ledgerEntry.deleteMany({ where: { id: { in: reversals.map(row => row.id) } } });
        }

        return serializePrisma(purchase);
    }, { timeout: 30000 });
  }

  async permanentlyDeletePurchase(id: string, _userId: string) {
    return await db.purchase.delete({
      where: { id, deletedAt: { not: null }, allocations: { none: {} }, payments: { none: {} } }
    });
  }
}
