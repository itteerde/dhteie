/**
 * dhteie — Entry Point
 * Loads isolated features behind error boundaries and exposes the diagnostics API.
 */

import {
    MODULE_ID,
    registerFeature,
    guardFeature,
    getDiagnostics,
    setDebug,
} from "./guard.js";
import { initResourceTracker, checkResourceTracker } from "./features/resource-tracker.js";
import { initClientSettings, checkClientSettings } from "./features/client-settings.js";

/**
 * List of module features.
 * Each feature provides:
 *   - id: unique identifier used in logs & diagnostics
 *   - label: plain-language name shown to the GM if the feature pauses itself
 *   - init: optional function called during Foundry "init"
 *   - check: function called during Foundry "ready"; return { ok: true } or { ok: false, reason, details }
 *   - start: function called during Foundry "ready" only if check() passes
 */
const FEATURES = [
    {
        id: "resource-tracker",
        label: "Resource Change Tracker",
        init: initResourceTracker,
        check: checkResourceTracker,
        start: null, // Attach hooks inside check/start as preferred
    },
    {
        id: "client-settings",
        label: "Client Settings Persistence",
        init: initClientSettings,
        check: checkClientSettings,
        start: null,
    },
];

Hooks.once("init", () => {
    const mod = game.modules.get(MODULE_ID);
    if (mod) {
        mod.api = {
            getDiagnostics,
            setDebug,
        };
    }

    for (const feature of FEATURES) {
        registerFeature(feature.id, feature.label);

        if (typeof feature.init === "function") {
            guardFeature(feature.id, "init", () => feature.init());
        }
    }
});

Hooks.once("ready", () => {
    for (const feature of FEATURES) {
        guardFeature(feature.id, "ready", () => {
            if (typeof feature.check === "function") {
                const result = feature.check();
                if (result && result.ok === false) {
                    // check() should already have called reportDegraded(...) or we can handle it in guard.js
                    return;
                }
            }

            if (typeof feature.start === "function") {
                feature.start();
            }
        });
    }
});