'use client';

// The side panel both health pages report into: a header with the title and
// a close button, a scrolling form, and a sticky footer with the live health
// preview, Cancel and the save button. Each page fills in its own fields.

import React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Loader2, X } from 'lucide-react';
import { SheetOverlay, SheetPortal } from '@/components/ui/sheet';

export function ReportDrawerShell({
  title,
  subtitle,
  formId,
  onClose,
  onSubmit,
  preview,
  saveLabel,
  saving,
  error,
  children,
}: {
  title: string;
  subtitle: string;
  formId: string;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  /** The text after "Health" in the footer, e.g. "87% → 82%". */
  preview: React.ReactNode;
  saveLabel: string;
  saving: boolean;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => !o && onClose()}>
      <SheetPortal>
        <SheetOverlay className="bg-cv-text/30" />
        <DialogPrimitive.Content
          className="fixed inset-y-0 right-0 z-50 flex h-full w-full flex-col border-l border-cv-border bg-cv-surface font-sans text-cv-text transition ease-in-out data-[state=closed]:duration-300 data-[state=open]:duration-500 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-[560px]"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <div className="flex items-start justify-between gap-4 border-b border-cv-divider px-7 pb-5 pt-6 max-sm:px-4 max-sm:pt-[calc(1rem+env(safe-area-inset-top))]">
            <div className="flex flex-col gap-1">
              <DialogPrimitive.Title className="m-0 text-[20px] font-[600] tracking-[-0.01em]">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-[13px] text-cv-muted">{subtitle}</DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close
              aria-label="Close"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] border border-cv-border bg-cv-surface text-cv-muted hover:text-cv-text"
            >
              <X className="h-4 w-4" />
            </DialogPrimitive.Close>
          </div>

          <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-1 flex-col gap-[22px] overflow-y-auto px-7 py-6 max-sm:px-4">
            {children}
            {error && (
              <p role="alert" className="text-[13px] font-[500] text-cv-off-fg">
                {error}
              </p>
            )}
          </form>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cv-divider bg-cv-surface px-7 py-4 max-sm:px-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <div className="text-[13px] text-cv-muted" aria-live="polite">
              Health <span className="font-mono text-cv-text">{preview}</span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-11 rounded-[8px] border border-cv-control bg-cv-surface px-4 text-[14px] font-[500] text-cv-text hover:border-cv-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                form={formId}
                disabled={saving}
                className="flex h-11 items-center gap-2 rounded-[8px] border border-cv-text bg-cv-text px-[18px] text-[14px] font-[500] text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {saveLabel}
              </button>
            </div>
          </div>
        </DialogPrimitive.Content>
      </SheetPortal>
    </DialogPrimitive.Root>
  );
}

/** "87% → 82%", "no change", or a dash while the form isn't complete. */
export function previewText(p: { before: number; after: number } | null, sameText = 'no change'): string {
  if (!p) return '—';
  return p.before === p.after ? sameText : `${p.before}% → ${p.after}%`;
}
