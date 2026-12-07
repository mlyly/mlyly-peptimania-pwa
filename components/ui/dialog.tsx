"use client"

import * as React from "react"
import {cn} from "@/lib/utils"
import {XIcon} from "lucide-react"
import {Dialog as DialogPrimitive} from "radix-ui"

import {Button} from "@/components/ui/button"

function Dialog({
                    ...props
                }: React.ComponentProps<typeof DialogPrimitive.Root>) {
    return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
                           ...props
                       }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
    return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
                          ...props
                      }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
    return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
                         ...props
                     }: React.ComponentProps<typeof DialogPrimitive.Close>) {
    return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
                           className,
                           ...props
                       }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
    return (
        <DialogPrimitive.Overlay
            data-slot="dialog-overlay"
            className={cn(
                "fixed inset-0 z-50 bg-black/50 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
                className
            )}
            {...props}
        />
    )
}

function DialogContent({
                           className,
                           children,
                           showCloseButton = true,
                           onOpenAutoFocus,
                           onCloseAutoFocus,
                           ...props
                       }: React.ComponentProps<typeof DialogPrimitive.Content> & {
    showCloseButton?: boolean
}) {
    // Radix returns focus only to a <DialogTrigger>. Our dialogs are opened
    // from state (buttons, menu items, URL intents), so remember whatever had
    // focus when the dialog opened and return there on close; if that element
    // is gone (e.g. a deleted row), land on <main> rather than <body>.
    const returnFocusRef = React.useRef<HTMLElement | null>(null)
    // Fires on every open, before Radix moves focus into the dialog.
    const handleOpenAutoFocus = React.useCallback((event: Event) => {
        const active = document.activeElement
        returnFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null
        onOpenAutoFocus?.(event)
    }, [onOpenAutoFocus])
    const handleCloseAutoFocus = React.useCallback((event: Event) => {
        onCloseAutoFocus?.(event)
        if (event.defaultPrevented) return
        event.preventDefault()
        const target = returnFocusRef.current
        if (target?.isConnected) target.focus({preventScroll: true})
        else document.getElementById("main")?.focus({preventScroll: true})
    }, [onCloseAutoFocus])

    return (
        <DialogPortal data-slot="dialog-portal">
            <DialogOverlay/>
            <DialogPrimitive.Content
                data-slot="dialog-content"
                onOpenAutoFocus={handleOpenAutoFocus}
                onCloseAutoFocus={handleCloseAutoFocus}
                className={cn(
                    // Phones: bottom sheet (full width, thumb-reachable actions,
                    // slides up). sm+: centred dialog. Both scroll internally
                    // and keep DialogFooter pinned to the bottom edge.
                    "fixed inset-x-0 bottom-0 z-50 grid max-h-[92dvh] w-full gap-4 overflow-y-auto overscroll-contain rounded-t-2xl border-t bg-background p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-lg duration-200 outline-none",
                    "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom",
                    "sm:inset-x-auto sm:bottom-auto sm:top-[50%] sm:left-[50%] sm:max-h-[88vh] sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg sm:border sm:pb-6",
                    "sm:data-[state=open]:slide-in-from-bottom-2 sm:data-[state=open]:zoom-in-95 sm:data-[state=closed]:slide-out-to-bottom-2 sm:data-[state=closed]:zoom-out-95",
                    className
                )}
                {...props}
            >
                {children}
                {showCloseButton && (
                    <DialogPrimitive.Close
                        data-slot="dialog-close"
                        className="absolute top-4 right-4 rounded-xs opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
                    >
                        <XIcon/>
                        <span className="sr-only">Close</span>
                    </DialogPrimitive.Close>
                )}
            </DialogPrimitive.Content>
        </DialogPortal>
    )
}

function DialogHeader({className, ...props}: React.ComponentProps<"div">) {
    return (
        <div
            data-slot="dialog-header"
            className={cn("flex flex-col gap-1.5 pr-8 text-left", className)}
            {...props}
        />
    )
}

function DialogFooter({
                          className,
                          showCloseButton = false,
                          children,
                          ...props
                      }: React.ComponentProps<"div"> & {
    showCloseButton?: boolean
}) {
    return (
        <div
            data-slot="dialog-footer"
            className={cn(
                // Sticky action row: stays visible while a long form scrolls.
                // The negative margins cancel DialogContent's padding so the
                // bar spans edge to edge; it must be the content's last child
                // (directly or as the last child of a full-height <form>).
                // Sticky offsets are measured inside the scroller's padding,
                // so a negative bottom equal to that padding pins it flush.
                "sticky -bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-10 -mx-6 -mb-[max(1.5rem,env(safe-area-inset-bottom))] flex flex-col-reverse gap-2 border-t bg-background px-6 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:-bottom-6 sm:-mb-6 sm:flex-row sm:justify-end sm:pb-6",
                className
            )}
            {...props}
        >
            {children}
            {showCloseButton && (
                <DialogPrimitive.Close asChild>
                    <Button variant="outline">Close</Button>
                </DialogPrimitive.Close>
            )}
        </div>
    )
}

function DialogTitle({
                         className,
                         ...props
                     }: React.ComponentProps<typeof DialogPrimitive.Title>) {
    return (
        <DialogPrimitive.Title
            data-slot="dialog-title"
            className={cn("text-lg leading-none font-semibold", className)}
            {...props}
        />
    )
}

function DialogDescription({
                               className,
                               ...props
                           }: React.ComponentProps<typeof DialogPrimitive.Description>) {
    return (
        <DialogPrimitive.Description
            data-slot="dialog-description"
            className={cn("text-sm text-muted-foreground", className)}
            {...props}
        />
    )
}

export {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogOverlay,
    DialogPortal,
    DialogTitle,
    DialogTrigger,
}
