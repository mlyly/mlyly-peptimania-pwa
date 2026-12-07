import * as React from "react";
import {Search} from "lucide-react";

import {Input} from "@/components/ui/input";

export interface ListToolbarProps {
    query: string;
    onQueryChange: (value: string) => void;
    searchPlaceholder: string;
    searchLabel: string;
    /** Filter/sort selects, rendered after the search field. */
    filters?: React.ReactNode;
    /** Primary action button, pinned to the end. */
    action?: React.ReactNode;
}

/**
 * Search + filters + primary action row shared by the list pages. On narrow
 * screens the search takes the full first line and the filters and action
 * wrap beneath it.
 */
export function ListToolbar({
                                query,
                                onQueryChange,
                                searchPlaceholder,
                                searchLabel,
                                filters,
                                action,
                            }: ListToolbarProps) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-full flex-1 sm:min-w-36">
                <Search
                    className="text-muted-foreground pointer-events-none absolute inset-y-0 left-3 my-auto size-4"
                    aria-hidden
                />
                <Input
                    type="search"
                    value={query}
                    onChange={(event) => onQueryChange(event.target.value)}
                    placeholder={searchPlaceholder}
                    aria-label={searchLabel}
                    className="pl-9"
                />
            </div>
            {filters}
            {action && <div className="ml-auto">{action}</div>}
        </div>
    );
}
