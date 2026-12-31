"use client";

import React, { useState } from "react";
import { PurchaseEngine } from "./PurchaseEngine";
import { PurchaseUpload } from "./PurchaseUpload";
import { Sparkles, ArrowLeft } from "lucide-react";
import { Button } from "@/ui/core/Button";
import { useRouter } from "next/navigation";

interface PurchasePageClientProps {
    vendors: any[];
    products: any[];
}

export function PurchasePageClient({ vendors, products }: PurchasePageClientProps) {
    const [mode, setMode] = useState<"upload" | "form">("upload");
    const [extractedData, setExtractedData] = useState<any>(null);
    const router = useRouter();

    const handleExtract = (data: any) => {
        const vendorGst = typeof data.vendorGst === "object" ? data.vendorGst?.value ?? "" : (data.vendorGst || "");
        const invoiceNo = typeof data.invoiceNo === "object" ? data.invoiceNo?.value ?? "" : (data.invoiceNo || "");
        const date = typeof data.date === "object" ? data.date?.value ?? "" : (data.date || "");

        const matchingVendor = vendorGst
            ? vendors.find(v => v.gst?.toUpperCase() === String(vendorGst).toUpperCase())
            : null;

        const mappedItems = (data.items || []).map((item: any) => {
            const description = typeof item.description === "object" ? item.description?.value ?? "" : (item.description || "");
            const hsn = typeof item.hsn === "object" ? item.hsn?.value ?? "" : (item.hsn || "");
            const qty = Number(typeof item.qty === "object" ? item.qty?.value ?? 0 : (item.qty || 0));
            const rate = Number(typeof item.rate === "object" ? item.rate?.value ?? 0 : (item.rate || 0));
            const product = products.find(p => p.id === item.productId);
            return {
                productId: item.productId || "",
                description,
                qty,
                rate: product ? Number(product.purchaseRate) : rate,
                sellingRate: product ? Number(product.sellingRate) : rate * 1.1,
                taxPercent: product ? Number(product.gstRate) : 18,
                hsn: hsn || product?.hsn || ""
            };
        });

        const extracted = {
            vendorId: matchingVendor?.id || "",
            purchaseNo: invoiceNo,
            invoiceNo,
            date,
            lineItems: mappedItems
        };

        if (data.mode === "resell") {
            sessionStorage.setItem("jezzy_resell_pack", JSON.stringify(extracted));
            router.push("/invoices/new?source=resell");
            return;
        }

        setExtractedData(extracted);
        setMode("form");
    };

    return (
        <div className="space-y-5 max-w-6xl mx-auto pb-16">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="text-xl font-semibold tracking-tight text-slate-900">
                        {mode === "upload" ? "New Purchase Bill" : "Log Purchase Bill"}
                    </h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                        {mode === "upload"
                            ? "Upload a vendor bill to extract line items automatically, or switch to manual entry."
                            : "Review and save the vendor purchase bill to update inventory and ITC."}
                    </p>
                </div>

                <div className="flex items-center gap-2">
                    {mode === "form" ? (
                        <Button
                            variant="outline"
                            size="md"
                            onClick={() => setMode("upload")}
                        >
                            <ArrowLeft className="w-4 h-4 mr-1.5" />
                            Upload Bill Instead
                        </Button>
                    ) : (
                        <Button
                            variant="outline"
                            size="md"
                            onClick={() => setMode("form")}
                        >
                            <Sparkles className="w-4 h-4 mr-1.5 text-slate-500" />
                            Manual Entry
                        </Button>
                    )}
                </div>
            </div>

            {mode === "upload" ? (
                <PurchaseUpload products={products} onExtract={handleExtract} />
            ) : (
                <PurchaseEngine
                    vendors={vendors}
                    products={products}
                    initialData={extractedData}
                />
            )}
        </div>
    );
}
