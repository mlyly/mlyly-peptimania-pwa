"use client";

import * as React from "react";
import {AlertTriangle} from "lucide-react";

import {Button} from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {Input} from "@/components/ui/input";
import {cn} from "@/lib/utils";

export interface ConfirmDialogProps {
    open: boolean;
    title: string;
    description: React.ReactNode;
    confirmLabel?: string;
    cancelLabel?: string;
    /** Use the destructive styling and add a warning icon. */
    destructive?: boolean;
    /** Require the user to type this exact phrase before confirming. */
    requirePhrase?: string;
    requirePhraseLabel?: string;
    busy?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}

/**
 * Confirmation modal on the shared Dialog primitive: focus trap, Escape and
 * outside-click cancel (blocked while `busy`), the non-destructive button
 * focused first, and the same bottom-sheet layout on phones as every other
 * dialog.
 */
export function ConfirmDialog({
                                  open,
                                  title,
                                  description,
                                  confirmLabel = "Confirm",
                                  cancelLabel = "Cancel",
                                  destructive = false,
                                  requirePhrase,
                                  requirePhraseLabel,
                                  busy = false,
                                  onConfirm,
                                  onCancel,
                              }: ConfirmDialogProps) {
    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next && !busy) onCancel();
            }}
        >
            <DialogContent
                role="alertdialog"
                showCloseButton={false}
                className="sm:max-w-md"
                onInteractOutside={(event) => {
                    if (busy) event.preventDefault();
                }}
                onEscapeKeyDown={(event) => {
                    if (busy) event.preventDefault();
                }}
                onOpenAutoFocus={(event) => {
                    // Start on the safe choice, not the first field/button.
                    event.preventDefault();
                    (event.currentTarget as HTMLElement | null)
                        ?.querySelector<HTMLButtonElement>("[data-confirm-cancel]")
                        ?.focus();
                }}
            >
                {/* Mounted only while open, so the typed phrase starts fresh. */}
                {open && (
                    <ConfirmBody
                        title={title}
                        description={description}
                        confirmLabel={confirmLabel}
                        cancelLabel={cancelLabel}
                        destructive={destructive}
                        requirePhrase={requirePhrase}
                        requirePhraseLabel={requirePhraseLabel}
                        busy={busy}
                        onConfirm={onConfirm}
                        onCancel={onCancel}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}

function ConfirmBody({
                         title,
                         description,
                         confirmLabel,
                         cancelLabel,
                         destructive,
                         requirePhrase,
                         requirePhraseLabel,
                         busy,
                         onConfirm,
                         onCancel,
                     }: Omit<ConfirmDialogProps, "open"> & { confirmLabel: string; cancelLabel: string }) {
    const [phrase, setPhrase] = React.useState("");
    const phraseSatisfied = !requirePhrase || phrase === requirePhrase;

    return (
        <>
            <DialogHeader className="flex-row items-start gap-3 pr-0">
                {destructive && (
                    <AlertTriangle className="text-destructive mt-0.5 size-5 shrink-0" aria-hidden/>
                )}
                <div className="min-w-0 space-y-1.5">
                    <DialogTitle className="text-base">{title}</DialogTitle>
                    <DialogDescription asChild>
                        <div>{description}</div>
                    </DialogDescription>
                </div>
            </DialogHeader>

            {requirePhrase && (
                <div className="space-y-1.5">
                    {requirePhraseLabel && (
                        <p className="text-muted-foreground text-xs">{requirePhraseLabel}</p>
                    )}
                    <Input
                        value={phrase}
                        onChange={(event) => setPhrase(event.target.value)}
                        aria-label={`Type ${requirePhrase} to confirm`}
                        autoComplete="off"
                        spellCheck={false}
                        aria-invalid={phrase.length > 0 && !phraseSatisfied}
                        className={cn(phrase.length > 0 && !phraseSatisfied && "border-destructive")}
                    />
                </div>
            )}

            <DialogFooter>
                <Button variant="outline" onClick={onCancel} disabled={busy} data-confirm-cancel>
                    {cancelLabel}
                </Button>
                <Button
                    variant={destructive ? "destructive" : "default"}
                    onClick={onConfirm}
                    disabled={!phraseSatisfied || busy}
                >
                    {confirmLabel}
                </Button>
            </DialogFooter>
        </>
    );
}
