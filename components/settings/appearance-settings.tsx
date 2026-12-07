"use client";

import * as React from "react";
import {Monitor, Moon, Palette, Sun, type LucideIcon} from "lucide-react";

import {Button} from "@/components/ui/button";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {
    readThemePreference,
    THEME_CHANGE_EVENT,
    THEME_PREFERENCES,
    THEME_STORAGE_KEY,
    type ThemePreference,
    writeThemePreference,
} from "@/lib/theme";
import {cn} from "@/lib/utils";

const OPTION_META: Record<ThemePreference, { label: string; icon: LucideIcon }> = {
    system: {label: "System", icon: Monitor},
    light: {label: "Light", icon: Sun},
    dark: {label: "Dark", icon: Moon},
};

function subscribe(onChange: () => void): () => void {
    const onStorage = (event: StorageEvent) => {
        if (event.key === THEME_STORAGE_KEY) onChange();
    };
    window.addEventListener(THEME_CHANGE_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
        window.removeEventListener(THEME_CHANGE_EVENT, onChange);
        window.removeEventListener("storage", onStorage);
    };
}

/** Current theme preference, in sync across components and tabs. */
function useThemePreference(): ThemePreference {
    return React.useSyncExternalStore(subscribe, readThemePreference, () => "system");
}

/** Settings → Appearance: System / Light / Dark colour scheme. */
export function AppearanceSettings() {
    const preference = useThemePreference();

    return (
        <Card>
            <CardHeader className="border-b py-4">
                <CardTitle className="flex items-center gap-2 text-base">
                    <Palette className="size-4" aria-hidden/>
                    Appearance
                </CardTitle>
                <CardDescription>
                    Follow the device setting, or always use a light or dark theme on
                    this device.
                </CardDescription>
            </CardHeader>
            <CardContent className="py-4">
                <div
                    role="radiogroup"
                    aria-label="Colour theme"
                    className="bg-muted/50 flex w-fit max-w-full gap-1 rounded-lg border p-1"
                >
                    {THEME_PREFERENCES.map((option) => {
                        const {label, icon: Icon} = OPTION_META[option];
                        const active = option === preference;
                        return (
                            <Button
                                key={option}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                size="sm"
                                variant={active ? "default" : "ghost"}
                                onClick={() => writeThemePreference(option)}
                                className={cn(
                                    "h-7 px-2.5 text-xs",
                                    !active && "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                <Icon className="size-3.5" aria-hidden/>
                                {label}
                            </Button>
                        );
                    })}
                </div>
            </CardContent>
        </Card>
    );
}
