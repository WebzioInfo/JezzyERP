"use client";

import React, { useState } from "react";
import { Upload, Loader2, Sparkles, CheckCircle2, ChevronRight, ShoppingCart, Repeat, PackagePlus } from "lucide-react";
import { Button } from "@/ui/core/Button";
import { Card, CardContent } from "@/ui/core/Card";
import { createQuickProductAction } from "@/features/inventory/actions/productActions";
import { Input } from "@/ui/core/Input";
import { useToast } from "@/context/ToastContext";

interface ExtractedItem {
    description: string;
    hsn: string;
    qty: number;
    rate: number;
    amount: number;
    productId?: string;
}

interface PurchaseUploadProps {
    products: any[];
    onExtract: (data: any) => void;
}

function unwrap(val: any): string {
    if (val === null || val === undefined) return "";
    if (typeof val === "object" && "value" in val) return String(val.value ?? "");
    return String(val);
}

function unwrapNum(val: any): number {
    if (val === null || val === undefined) return 0;
    if (typeof val === "object" && "value" in val) return Number(val.value ?? 0) || 0;
    return Number(val) || 0;
}

export function PurchaseUpload({ products, onExtract }: PurchaseUploadProps) {
    const [isUploading, setIsUploading] = useState(false);
    const [extractedData, setExtractedData] = useState<any>(null);
    const [localProducts, setLocalProducts] = useState<any[]>(products);
    const [isAddingProduct, setIsAddingProduct] = useState<number | null>(null);
    const { success, error, info } = useToast();

    React.useEffect(() => {
        setLocalProducts(products);
    }, [products]);

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setIsUploading(true);
        const formData = new FormData();
        formData.append("file", file);

        try {
            info("Analyzing your vendor bill...");
            const res = await fetch("/api/purchases/extract", {
                method: "POST",
                body: formData,
            });

            const result = await res.json();
            if (result.success) {
                const raw = result.data || {};
                const normalized = {
                    ...raw,
                    invoiceNo: unwrap(raw.invoiceNo),
                    vendorGst: unwrap(raw.vendorGst),
                    date: unwrap(raw.date),
                    items: Array.isArray(raw.items)
                        ? raw.items.map((item: any) => ({
                            description: unwrap(item.description),
                            hsn: unwrap(item.hsn),
                            qty: unwrapNum(item.qty),
                            rate: unwrapNum(item.rate),
                            amount: unwrapNum(item.amount),
                            productId: item.productId || "",
                        }))
                        : [],
                };
                setExtractedData(normalized);
                const missingFields = !normalized.invoiceNo || !normalized.date || normalized.items.length === 0;
                if (missingFields) {
                    info("Partial data extracted. Some bill formats vary — please review and fill in any missing fields.");
                } else {
                    success("Bill extracted successfully. Please review the details.");
                }
            } else {
                error(result.error || "Failed to extract bill data.");
            }
        } catch {
            error("A network error occurred during extraction.");
        } finally {
            setIsUploading(false);
        }
    };

    const handleQuickAdd = async (idx: number) => {
        const item = extractedData.items[idx];
        setIsAddingProduct(idx);

        try {
            const res = await createQuickProductAction({
                description: item.description,
                purchaseRate: item.rate,
                hsn: item.hsn,
            });

            if ("success" in res && res.success && "product" in res) {
                success(`"${item.description}" added to catalog.`);
                setLocalProducts([...localProducts, res.product]);

                const newItems = [...extractedData.items];
                newItems[idx].productId = res.product.id;
                setExtractedData({ ...extractedData, items: newItems });
            } else {
                error("Failed to add product to catalog.");
            }
        } catch {
            error("Error creating product.");
        } finally {
            setIsAddingProduct(null);
        }
    };

    if (extractedData) {
        return (
            <Card>
                <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    </div>
                    <div>
                        <h3 className="text-sm font-semibold text-slate-900">Review Extracted Bill Data</h3>
                        <p className="text-xs text-slate-500">Verify the vendor bill number, date, and line items before saving.</p>
                    </div>
                </div>

                <CardContent className="p-5 space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <Input
                            label="Vendor Bill / Invoice #"
                            value={extractedData.invoiceNo}
                            onChange={(e) => setExtractedData({ ...extractedData, invoiceNo: e.target.value })}
                            placeholder="e.g. SUP/2026/001"
                        />
                        <Input
                            label="Bill Date"
                            type="date"
                            value={extractedData.date}
                            onChange={(e) => setExtractedData({ ...extractedData, date: e.target.value })}
                        />
                        <Input
                            label="Vendor GST (Read-only)"
                            value={extractedData.vendorGst}
                            disabled
                        />
                    </div>

                    <div className="space-y-3">
                        <div className="flex items-center gap-2">
                            <ShoppingCart className="w-4 h-4 text-slate-500" />
                            <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">Bill Items</h4>
                        </div>

                        <div className="overflow-x-auto rounded-lg border border-slate-200">
                            <table className="w-full text-left text-sm">
                                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                                    <tr>
                                        <th className="px-4 py-2.5 font-medium">Description</th>
                                        <th className="px-4 py-2.5 font-medium w-24">Qty</th>
                                        <th className="px-4 py-2.5 font-medium w-28">Rate</th>
                                        <th className="px-4 py-2.5 font-medium w-64">Catalog Mapping</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 bg-white">
                                    {extractedData.items.map((item: ExtractedItem, idx: number) => (
                                        <tr key={idx} className="hover:bg-slate-50/60">
                                            <td className="px-4 py-2.5">
                                                <input
                                                    className="w-full bg-transparent border border-transparent hover:border-slate-200 focus:border-slate-400 rounded px-2 py-1 text-sm text-slate-900 focus:outline-none"
                                                    value={item.description}
                                                    onChange={(e) => {
                                                        const newItems = [...extractedData.items];
                                                        newItems[idx].description = e.target.value;
                                                        setExtractedData({ ...extractedData, items: newItems });
                                                    }}
                                                />
                                            </td>
                                            <td className="px-4 py-2.5">
                                                <input
                                                    className="w-20 bg-transparent border border-transparent hover:border-slate-200 focus:border-slate-400 rounded px-2 py-1 text-sm text-slate-900 focus:outline-none tabular-nums"
                                                    type="number"
                                                    value={item.qty}
                                                    onChange={(e) => {
                                                        const newItems = [...extractedData.items];
                                                        newItems[idx].qty = parseFloat(e.target.value) || 0;
                                                        setExtractedData({ ...extractedData, items: newItems });
                                                    }}
                                                />
                                            </td>
                                            <td className="px-4 py-2.5">
                                                <input
                                                    className="w-24 bg-transparent border border-transparent hover:border-slate-200 focus:border-slate-400 rounded px-2 py-1 text-sm text-slate-900 focus:outline-none tabular-nums"
                                                    type="number"
                                                    value={item.rate}
                                                    onChange={(e) => {
                                                        const newItems = [...extractedData.items];
                                                        newItems[idx].rate = parseFloat(e.target.value) || 0;
                                                        setExtractedData({ ...extractedData, items: newItems });
                                                    }}
                                                />
                                            </td>
                                            <td className="px-4 py-2.5">
                                                <div className="flex items-center gap-2">
                                                    <select
                                                        className="flex-1 h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:outline-none focus:border-slate-400"
                                                        value={item.productId || ""}
                                                        onChange={(e) => {
                                                            const newItems = [...extractedData.items];
                                                            newItems[idx].productId = e.target.value;
                                                            setExtractedData({ ...extractedData, items: newItems });
                                                        }}
                                                    >
                                                        <option value="">Map to product...</option>
                                                        {localProducts.map((p) => (
                                                            <option key={p.id} value={p.id}>{p.description}</option>
                                                        ))}
                                                    </select>
                                                    {!item.productId && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleQuickAdd(idx)}
                                                            disabled={isAddingProduct === idx}
                                                            title="Add to product catalog"
                                                            className="h-8 w-8 rounded-md border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50 cursor-pointer shrink-0"
                                                        >
                                                            {isAddingProduct === idx ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PackagePlus className="w-3.5 h-3.5" />}
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                    {extractedData.items.length === 0 && (
                                        <tr>
                                            <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-400">
                                                No line items extracted. You can continue to the form and add them manually.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-slate-100">
                        <Button
                            variant="primary"
                            size="md"
                            onClick={() => onExtract({ ...extractedData, mode: "purchase" })}
                        >
                            <span>Continue as Purchase</span>
                            <ChevronRight className="w-4 h-4 ml-1" />
                        </Button>
                        <Button
                            variant="outline"
                            size="md"
                            onClick={() => onExtract({ ...extractedData, mode: "resell" })}
                        >
                            <Repeat className="w-4 h-4 mr-1.5" />
                            <span>Create Sales Invoice (Resell)</span>
                        </Button>
                        <Button
                            variant="ghost"
                            size="md"
                            onClick={() => setExtractedData(null)}
                            className="ml-auto text-slate-500"
                        >
                            Discard
                        </Button>
                    </div>
                </CardContent>
            </Card>
        );
    }

    return (
        <Card className="border-dashed border-2 border-slate-200 bg-white">
            <CardContent className="p-12 flex flex-col items-center justify-center text-center">
                <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center mb-4">
                    {isUploading ? (
                        <Loader2 className="w-6 h-6 text-slate-700 animate-spin" />
                    ) : (
                        <Upload className="w-6 h-6 text-slate-600" />
                    )}
                </div>

                <h3 className="text-base font-semibold text-slate-900">
                    {isUploading ? "Extracting bill details..." : "Upload Vendor Purchase Bill"}
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-sm leading-relaxed">
                    Upload a PDF or image (JPG, PNG) of the supplier&apos;s invoice to automatically extract the bill number, date, and line items.
                </p>

                <label className="mt-6">
                    <span className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-xs hover:bg-slate-800 transition-colors cursor-pointer">
                        <Sparkles className="w-4 h-4 mr-2" />
                        {isUploading ? "Processing..." : "Select Bill File"}
                    </span>
                    <input
                        type="file"
                        className="hidden"
                        accept=".pdf,image/*"
                        onChange={handleFileUpload}
                        disabled={isUploading}
                    />
                </label>

                <p className="text-[11px] text-slate-400 mt-4">
                    Supports PDF, JPG, and PNG files
                </p>
            </CardContent>
        </Card>
    );
}
