"use client";

import React, { useState } from "react";
import { Modal } from "@/ui/core/Modal";
import { Button } from "@/ui/core/Button";
import { FolderPlus, Copy, Check, Download, Loader2 } from "lucide-react";

interface PdfDownloadPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  folderName: string;
  fileName?: string;
  isDownloading?: boolean;
  onDownload: () => void;
  onForceDownload: () => void;
}

export function PdfDownloadPromptModal({
  isOpen,
  onClose,
  folderName,
  fileName,
  isDownloading = false,
  onDownload,
  onForceDownload,
}: PdfDownloadPromptModalProps) {
  const [copiedField, setCopiedField] = useState<"folder" | "file" | null>(null);

  const handleCopy = async (value: string, field: "folder" | "file") => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const input = document.createElement("input");
      input.value = value;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      input.remove();
    }
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Save Invoice PDF">
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-amber-900">
          <FolderPlus className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs leading-relaxed">
            <p className="font-semibold">Create a folder before saving (recommended)</p>
            <p className="text-amber-800">
              Browsers cannot create folders automatically. If a folder with the name below does not exist, create it and save the PDF inside it — or force download anywhere without a folder.
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-700 block">
            Suggested Folder Name
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={folderName}
              className="flex-1 h-10 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-mono text-slate-900 focus:outline-none"
            />
            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={() => handleCopy(folderName, "folder")}
              className="shrink-0"
            >
              {copiedField === "folder" ? (
                <>
                  <Check className="w-3.5 h-3.5 mr-1.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 mr-1.5" />
                  Copy
                </>
              )}
            </Button>
          </div>
        </div>

        {fileName && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 block">
              Suggested File Name
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={fileName}
                className="flex-1 h-10 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-mono text-slate-900 focus:outline-none"
              />
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => handleCopy(fileName, "file")}
                className="shrink-0"
              >
                {copiedField === "file" ? (
                  <>
                    <Check className="w-3.5 h-3.5 mr-1.5 text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 mr-1.5" />
                    Copy
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-slate-100">
          <Button
            type="button"
            variant="primary"
            size="md"
            className="flex-1"
            onClick={onDownload}
            disabled={isDownloading}
          >
            {isDownloading ? (
              <>
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                Downloading...
              </>
            ) : (
              <>
                <Download className="w-4 h-4 mr-1.5" />
                Download PDF
              </>
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="md"
            className="flex-1"
            onClick={onForceDownload}
            disabled={isDownloading}
          >
            Force Download (No Folder)
          </Button>
        </div>
      </div>
    </Modal>
  );
}
