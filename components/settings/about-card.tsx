import {Info} from "lucide-react";

import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {LAST_MODIFIED, LAST_MODIFIED_TIME} from "@/lib/app-info";

/** Settings → About: app identity and build stamp (was the global footer). */
export function AboutCard() {
    return (
        <Card>
            <CardHeader className="border-b py-4">
                <CardTitle className="flex items-center gap-2 text-base">
                    <Info className="size-4" aria-hidden/>
                    About
                </CardTitle>
            </CardHeader>
            <CardContent className="text-muted-foreground flex flex-col gap-1 py-4 text-sm">
                <p>
                    <span className="text-foreground font-medium">Peptimania</span> — privacy-first,
                    offline-capable peptide &amp; medication tracker.
                </p>
                <p className="text-xs">
                    Last updated {LAST_MODIFIED} {LAST_MODIFIED_TIME}
                </p>
            </CardContent>
        </Card>
    );
}
