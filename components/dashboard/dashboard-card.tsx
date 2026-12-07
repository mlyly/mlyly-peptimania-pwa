import * as React from "react";
import Link from "next/link";
import {ChevronRight, type LucideIcon} from "lucide-react";

import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";

/**
 * Frame for a dashboard module: icon + title, a "see all" link to the
 * owning page, and compact content.
 */
export function DashboardCard({
                                  icon: Icon,
                                  title,
                                  href,
                                  linkLabel,
                                  children,
                              }: {
    icon: LucideIcon;
    title: string;
    href: string;
    linkLabel: string;
    children: React.ReactNode;
}) {
    return (
        <Card className="gap-3 py-4">
            <CardHeader className="flex flex-row items-center justify-between gap-2 px-4">
                <CardTitle className="flex items-center gap-2 text-sm">
                    <Icon className="text-muted-foreground size-4" aria-hidden/>
                    {title}
                </CardTitle>
                <Link
                    href={href}
                    className="text-muted-foreground hover:text-foreground -mr-1 inline-flex items-center gap-0.5 rounded-md px-1 text-xs font-medium"
                >
                    {linkLabel}
                    <ChevronRight className="size-3.5" aria-hidden/>
                </Link>
            </CardHeader>
            <CardContent className="px-4">{children}</CardContent>
        </Card>
    );
}
