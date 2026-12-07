import * as React from "react";
import {cva, type VariantProps} from "class-variance-authority";
import {CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon} from "lucide-react";

import {cn} from "@/lib/utils";

const calloutVariants = cva("flex items-start gap-2 rounded-lg border px-3 py-2 text-xs", {
    variants: {
        tone: {
            warning: "border-warning-solid/40 bg-warning-solid/10 text-warning",
            info: "border-info-solid/40 bg-info-solid/10 text-info",
            success: "border-success-solid/40 bg-success-solid/10 text-success",
            destructive: "border-destructive/40 bg-destructive/10 text-destructive",
        },
    },
    defaultVariants: {tone: "warning"},
});

const TONE_ICON: Record<NonNullable<VariantProps<typeof calloutVariants>["tone"]>, LucideIcon> = {
    warning: TriangleAlert,
    info: Info,
    success: CircleCheck,
    destructive: CircleAlert,
};

export interface CalloutProps
    extends Omit<React.ComponentProps<"div">, "title">,
        VariantProps<typeof calloutVariants> {
    /** Bold first line; the children follow as body text. */
    title?: React.ReactNode;
    /** Override the tone's default icon; `null` hides it. */
    icon?: LucideIcon | null;
}

/**
 * Inline status message (warnings, notes, confirmations) in the app's
 * semantic status colours. Use instead of ad-hoc amber/sky/emerald boxes.
 */
export function Callout({tone, title, icon, className, children, role, ...props}: CalloutProps) {
    const Icon = icon === null ? null : (icon ?? TONE_ICON[tone ?? "warning"]);
    return (
        <div
            data-slot="callout"
            role={role ?? (tone === "destructive" ? "alert" : undefined)}
            className={cn(calloutVariants({tone}), className)}
            {...props}
        >
            {Icon && <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden/>}
            <div className="min-w-0 flex-1 space-y-0.5">
                {title && <p className="font-medium">{title}</p>}
                {children && <div className={cn(title && "text-foreground/80")}>{children}</div>}
            </div>
        </div>
    );
}
