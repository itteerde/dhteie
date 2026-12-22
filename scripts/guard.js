/**
 * dhteie — Error Boundaries, Logging & Diagnostics
 * Ensures module failures never block Foundry core, Foundryborne, or other features.
 */

import { MODULE_ID } from "./config.js";

/** @type {boolean} */
let debugEnabled = false;

/** @type {Map<string, { id: string, label: string, status: "active" | "degraded" | "disabled", errors: string[] }>} */
const featureState = new Map();

/** @type {Set<string>} Deduplicates console logs and GM notifications per session */
const reportedKeys = new Set();

/**
 * Enable or disable verbose debug logging for the current session.
 * Usage: game.modules.get("dhteie").api.setDebug(true)
 * @param {boolean} enabled
 */
export function setDebug(enabled) {
    debugEnabled = Boolean(enabled);
    console.info(`[${MODULE_ID} | guard] Debug logging ${debugEnabled ? "enabled" : "disabled"}.`);
}

/**
 * Register a feature so it can be tracked in diagnostics.
 * @param {string} featureId
 * @param {string} label - Plain-language name shown to the GM if the feature pauses.
 */
export function registerFeature(featureId, label) {
    if (!featureState.has(featureId)) {
        featureState.set(featureId, {
            id: featureId,
            label: label ?? featureId,
            status: "active",
            errors: [],
        });
    }
}

/**
 * Check whether a feature is still allowed to run this session.
 * @param {string} featureId
 * @returns {boolean}
 */
export function isFeatureActive(featureId) {
    const state = featureState.get(featureId);
    return state ? state.status === "active" : true;
}

/**
 * Emit a debug message (only when debugEnabled is true).
 * @param {string} featureId
 * @param {...any} args
 */
export function logDebug(featureId, ...args) {
    if (!debugEnabled) return;
    console.debug(`[${MODULE_ID} | ${featureId}]`, ...args);
}

/**
 * Mark a feature as degraded/disabled, log technical details for the maintainer,
 * and show a one-time plain-language warning to the GM only.
 *
 * @param {string} featureId
 * @param {string} gmMessage - Plain-language reason for the GM.
 * @param {string | Error} [technicalDetails] - Console details for the maintainer.
 * @param {"degraded" | "disabled"} [status="degraded"]
 */
export function reportDegraded(featureId, gmMessage, technicalDetails, status = "degraded") {
    const state = featureState.get(featureId);
    const label = state?.label ?? featureId;

    if (state) {
        state.status = status;
        const summary = technicalDetails instanceof Error
            ? technicalDetails.message
            : String(technicalDetails ?? gmMessage);
        if (!state.errors.includes(summary)) {
            state.errors.push(summary);
        }
    }

    const dedupeKey = `${featureId}:${gmMessage}`;
    if (reportedKeys.has(dedupeKey)) return;
    reportedKeys.add(dedupeKey);

    // Maintainer console output (always logged once per unique issue)
    console.warn(
        `[${MODULE_ID} | ${featureId}] Feature ${status}: ${gmMessage}`,
        technicalDetails ?? ""
    );

    // GM-only notification (never shown to players)
    if (globalThis.game?.user?.isGM && globalThis.ui?.notifications) {
        ui.notifications.warn(
            `dhteie: "${label}" paused itself (${gmMessage}). The game can continue normally.`,
            { permanent: false }
        );
    }
}

/**
 * Run a feature callback inside an isolated error boundary.
 * If the feature is already degraded/disabled, this is a silent no-op.
 * If the callback throws, that feature is disabled for the rest of the session.
 *
 * @template T
 * @param {string} featureId
 * @param {string} context - Short description of where this ran (e.g. "init", "ready", "updateActor").
 * @param {() => T} fn
 * @returns {T | undefined}
 */
export function guardFeature(featureId, context, fn) {
    if (!isFeatureActive(featureId)) return undefined;

    try {
        return fn();
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        const dedupeKey = `${featureId}:${context}:${errorMessage}`;

        const state = featureState.get(featureId);
        if (state) {
            state.status = "disabled";
            if (!state.errors.includes(`[${context}] ${errorMessage}`)) {
                state.errors.push(`[${context}] ${errorMessage}`);
            }
        }

        if (!reportedKeys.has(dedupeKey)) {
            reportedKeys.add(dedupeKey);
            console.error(`[${MODULE_ID} | ${featureId}] Uncaught error in ${context}; feature disabled for this session.`, err);

            if (globalThis.game?.user?.isGM && globalThis.ui?.notifications) {
                const label = state?.label ?? featureId;
                ui.notifications.warn(
                    `dhteie: "${label}" hit an unexpected error and paused itself. The game can continue normally.`,
                    { permanent: false }
                );
            }
        }

        return undefined;
    }
}

/**
 * Generate a copy-pasteable Markdown diagnostic report for GM -> Maintainer handoff.
 * Usage: game.modules.get("dhteie").api.getDiagnostics()
 * @returns {string}
 */
export function getDiagnostics() {
    const modVersion = game.modules.get(MODULE_ID)?.version ?? "unknown";
    const coreVersion = game.version ?? "unknown";
    const systemId = game.system?.id ?? "unknown";
    const systemVersion = game.system?.version ?? "unknown";

    const lines = [
        `### dhteie Diagnostics`,
        `- **Module:** \`${MODULE_ID}\` v${modVersion}`,
        `- **Foundry VTT:** v${coreVersion}`,
        `- **System:** \`${systemId}\` v${systemVersion}`,
        `- **User Role:** ${game.user?.isGM ? "GM" : "Player"}`,
        ``,
        `#### Features`,
    ];

    for (const feature of featureState.values()) {
        lines.push(`- **${feature.label}** (\`${feature.id}\`): \`${feature.status}\``);
        for (const err of feature.errors) {
            lines.push(`  - ${err}`);
        }
    }

    return lines.join("\n");
}