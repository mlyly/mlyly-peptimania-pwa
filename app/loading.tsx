import {Skeleton} from "@/components/ui/skeleton";

/**
 * Route-transition fallback. Mirrors `PageShell` (header + max-w-3xl column)
 * so navigation never flashes an empty viewport — important on slow
 * cold-starts of the installed PWA.
 */
export default function Loading() {
    return (
        <div
            className="flex flex-1 flex-col items-center gap-4 px-4 pt-4 pb-8 sm:gap-6 lg:pt-6"
            aria-busy="true"
            aria-live="polite"
        >
            <header className="flex w-full max-w-3xl flex-col gap-1.5">
                <Skeleton className="h-9 w-44"/>
                <Skeleton className="hidden h-4 w-full max-w-xl sm:block"/>
            </header>
            <main className="flex w-full max-w-3xl flex-col gap-4">
                <Skeleton className="h-32 w-full rounded-xl"/>
                <Skeleton className="h-56 w-full rounded-xl"/>
            </main>
        </div>
    );
}
