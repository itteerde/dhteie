/**
 * dhteie — Client Settings Persistence
 *
 * Mirrors selected client-scoped settings (volumes, chat bubbles, speaker focus)
 * into flags.dhteie.clientSettings on the User document so dynamic host IPs
 * (which reset browser localStorage) do not wipe user preferences.
 */

import { guardFeature, reportDegraded, logDebug } from "../guard.js";
import { MIRRORED_CLIENT_SETTINGS, MODULE_ID } from "../config.js";

const FEATURE_ID = "client-settings";
const FLAG_KEY = "clientSettings";

/** @type {Array<{ namespace: string, key: string, label: string }>} */
let validSettings = [];

/**
 * Register native Foundry world settings for this feature during `init`.
 */
export function initClientSettings() {
    game.settings.register(MODULE_ID, "enableClientSettings", {
        name: "Enable Client Settings Persistence",
        hint: "Mirror volumes, chat bubbles, and speaker focus to User flags so dynamic host IPs do not reset them.",
        scope: "world",
        config: true,
        type: Boolean,
        default: true,
    });
}

/**
 * Verify that all configured core setting keys exist in Foundry v14+
 * before restoring or watching them.
 */
export function checkClientSettings() {
    const missing = [];
    validSettings = [];

    for (const entry of MIRRORED_CLIENT_SETTINGS) {
        const fullKey = `${entry.namespace}.${entry.key}`;
        if (game.settings.settings.has(fullKey)) {
            validSettings.push(entry);
        } else {
            missing.push(`${entry.label} (${fullKey})`);
        }
    }

    if (validSettings.length === 0) {
        reportDegraded(
            FEATURE_ID,
            "None of the configured client settings exist in this Foundry version.",
            `Missing keys: ${missing.join(", ")}`,
            "disabled"
        );
        return { ok: false };
    }

    if (missing.length > 0) {
        console.warn(
            `[${MODULE_ID} | ${FEATURE_ID}] Skipping missing setting key(s): ${missing.join(", ")}`
        );
    }

    if (game.settings.get(MODULE_ID, "enableClientSettings")) {
        restoreSettings().catch((err) => {
            console.error(`[${MODULE_ID} | ${FEATURE_ID}] Failed to restore client settings.`, err);
        });
    }

    attachSettingWatcher();
    return { ok: true };
}

/**
 * Restore any previously saved client settings from User flags.
 */
async function restoreSettings() {
    const saved = game.user.getFlag(MODULE_ID, FLAG_KEY);
    if (!saved || typeof saved !== "object") {
        logDebug(FEATURE_ID, "No saved client settings flag found; seeding current values.");
        await saveAllCurrentSettings();
        return;
    }

    for (const entry of validSettings) {
        const fullKey = `${entry.namespace}.${entry.key}`;
        if (!(fullKey in saved)) continue;

        const currentVal = game.settings.get(entry.namespace, entry.key);
        const savedVal = saved[fullKey];

        if (currentVal !== savedVal) {
            logDebug(FEATURE_ID, `Restoring ${fullKey}: ${currentVal} -> ${savedVal}`);
            await game.settings.set(entry.namespace, entry.key, savedVal);
        }
    }
}

/**
 * Snapshot all current values of mirrored settings into flags.dhteie.clientSettings.
 */
async function saveAllCurrentSettings() {
    const snapshot = {};
    for (const entry of validSettings) {
        const fullKey = `${entry.namespace}.${entry.key}`;
        snapshot[fullKey] = game.settings.get(entry.namespace, entry.key);
    }
    await game.user.setFlag(MODULE_ID, FLAG_KEY, snapshot);
}

/**
 * Watch for changes to mirrored settings and persist them to User flags.
 */
function attachSettingWatcher() {
    Hooks.on("clientSettingChanged", (key, value) => {
        guardFeature(FEATURE_ID, "clientSettingChanged", () => {
            if (!game.settings.get(MODULE_ID, "enableClientSettings")) return;

            const match = validSettings.find((s) => `${s.namespace}.${s.key}` === key);
            if (!match) return;

            const currentFlags = game.user.getFlag(MODULE_ID, FLAG_KEY) ?? {};
            if (currentFlags[key] === value) return;

            logDebug(FEATURE_ID, `Saving ${key} = ${value}`);
            game.user
                .setFlag(MODULE_ID, FLAG_KEY, { ...currentFlags, [key]: value })
                .catch((err) => {
                    console.error(`[${MODULE_ID} | ${FEATURE_ID}] Failed to save setting "${key}".`, err);
                });
        });
    });
}