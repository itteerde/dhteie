/**
 * dhteie — Reusable Hook Spy (GM Diagnostic Tool)
 * Logs ChatMessage, Actor, Item, ActiveEffect, and Fear setting updates
 * with millisecond deltas and resolved token/actor UUIDs.
 */

import { MODULE_ID } from "../config.js";

/**
 * @typedef {object} SpyConfig
 * @property {boolean} [chat=true] - Log createChatMessage events.
 * @property {boolean} [actor=true] - Log updateActor events.
 * @property {boolean} [item=true] - Log updateItem events.
 * @property {boolean} [effect=true] - Log updateActiveEffect events.
 * @property {boolean} [fear=true] - Log updateSetting events matching fearKey.
 * @property {string} [fearKey="daggerheart.ResourcesFear"] - Global Fear setting key.
 * @property {number} [contentPreviewLength=250] - Max characters of chat message HTML to preview.
 * @property {boolean} [notify=true] - Show ui.notifications.info when starting/stopping.
 */

/**
 * @typedef {object} RelativeTimeInfo
 * @property {string} iso - UTC time formatted as HH:mm:ss.SSS.
 * @property {number} deltaPrevMs - Milliseconds elapsed since the previous logged event.
 * @property {number} sinceStartMs - Milliseconds elapsed since the spy was started or reset.
 */

/**
 * @typedef {object} ResolvedTargetInfo
 * @property {string | null} tokenId
 * @property {string | null} [actorId]
 * @property {string | null} name
 * @property {boolean | null} [linked]
 * @property {string | null} [tokenActorUuid]
 * @property {string | null} [actorUuid]
 */

/** @type {Required<SpyConfig>} */
const DEFAULT_SPY_CONFIG = {
    chat: true,
    actor: true,
    item: true,
    effect: true,
    fear: true,
    fearKey: "daggerheart.ResourcesFear",
    contentPreviewLength: 250,
    notify: true,
};

/** @type {Array<[string, number]>} */
let activeHooks = [];
/** @type {number} */
let startPerf = 0;
/** @type {number} */
let lastTs = 0;

/**
 * Compute relative timing metrics for a logged event.
 * @param {number} ts - Event timestamp in epoch milliseconds.
 * @returns {RelativeTimeInfo}
 */
function rel(ts) {
    const deltaPrevMs = ts - lastTs;
    lastTs = ts;
    return {
        iso: new Date(ts).toISOString().slice(11, 23),
        deltaPrevMs,
        sinceStartMs: Math.round(performance.now() - startPerf),
    };
}

/**
 * Extract target token and actor UUIDs from a ChatMessage.
 * @param {any} msg - Foundry ChatMessage document.
 * @returns {{ sysTargets: ResolvedTargetInfo[], dataTokens: ResolvedTargetInfo[] }}
 */
function resolveTargets(msg) {
    /** @type {ResolvedTargetInfo[]} */
    const sysTargets = Array.isArray(msg.system?.targets)
        ? msg.system.targets.map((/** @type {any} */ t) => ({
            tokenId: t?.id ?? null,
            actorId: t?.actorId ?? null,
            name: t?.name ?? null,
            tokenActorUuid: t?.id
                ? canvas.tokens?.get(t.id)?.actor?.uuid ?? "NOT_FOUND"
                : null,
        }))
        : [];

    /** @type {ResolvedTargetInfo[]} */
    const dataTokens = msg.content?.includes("data-token=")
        ? [
            ...new DOMParser()
                .parseFromString(msg.content, "text/html")
                .querySelectorAll("[data-token]"),
        ].map((el) => {
            const tokenId = el.getAttribute("data-token");
            const token = tokenId ? canvas.tokens?.get(tokenId) : null;
            return {
                tokenId,
                name: token?.name ?? null,
                linked: token?.document?.actorLink ?? null,
                actorUuid: token?.actor?.uuid ?? "NOT_FOUND",
            };
        })
        : [];

    return { sysTargets, dataTokens };
}

/**
 * Check whether the hook spy currently has active listeners registered.
 * @returns {boolean}
 */
export function isSpyActive() {
    return activeHooks.length > 0;
}

/**
 * Unregister all active spy hooks.
 * @param {{ notify?: boolean }} [options]
 * @returns {boolean} True if active hooks were stopped, false if already stopped.
 */
export function stopSpy({ notify = true } = {}) {
    if (!isSpyActive()) return false;
    for (const [name, id] of activeHooks) Hooks.off(name, id);
    activeHooks = [];
    console.info(`=== ${MODULE_ID} spy stopped ===`);
    if (notify && globalThis.ui?.notifications) {
        ui.notifications.info(`${MODULE_ID}: Hook spy stopped.`);
    }
    return true;
}

/**
 * Reset the relative millisecond clock used by the spy logs.
 * @returns {void}
 */
export function resetSpyClock() {
    startPerf = performance.now();
    lastTs = Date.now();
    console.info(`=== ${MODULE_ID} spy clock reset ===`);
}

/**
 * Start listening to configured Foundryborne hooks (GM-only).
 * @param {SpyConfig} [userConfig={}]
 * @returns {boolean} True if started successfully, false if non-GM.
 */
export function startSpy(userConfig = {}) {
    if (!game.user?.isGM) return false;
    if (isSpyActive()) stopSpy({ notify: false });

    /** @type {Required<SpyConfig>} */
    const cfg = foundry.utils.mergeObject(DEFAULT_SPY_CONFIG, userConfig, {
        inplace: false,
    });

    startPerf = performance.now();
    lastTs = Date.now();

    /**
     * @param {string} name
     * @param {(...args: any[]) => void} fn
     */
    const on = (name, fn) => {
        const id = Hooks.on(name, fn);
        activeHooks.push([name, id]);
    };

    if (cfg.chat) {
        on(
            "createChatMessage",
            /** @param {any} msg @param {any} _options @param {string} userId */
            (msg, _options, userId) => {
                safeLog("CHAT", () => {
                    const ts = msg.timestamp ?? Date.now();
                    const { sysTargets, dataTokens } = resolveTargets(msg);
                    return {
                        ...rel(ts),
                        user: game.users.get(userId)?.name ?? userId,
                        type: msg.type,
                        title: msg.system?.title ?? null,
                        speaker: foundry.utils.deepClone(msg.speaker ?? null),
                        source: foundry.utils.deepClone(msg.system?.source ?? null),
                        sysTargets,
                        dataTokens,
                        hasSave: msg.system?.hasSave ?? null,
                        targetSaves: foundry.utils.deepClone(msg.system?.targetSaves ?? null),
                        contentPreview: msg.content?.slice(0, cfg.contentPreviewLength) ?? "",
                        ts,
                    };
                });
            },
        );
    }

    if (cfg.actor) {
        on(
            "updateActor",
            /** @param {any} actor @param {any} change @param {any} options @param {string} userId */
            (actor, change, options, userId) => {
                safeLog("ACTOR", () => {
                    const ts = options?.modifiedTime ?? Date.now();
                    const token =
                        actor.token ?? actor.getActiveTokens?.()?.[0]?.document ?? null;
                    return {
                        ...rel(ts),
                        name: actor.name,
                        type: actor.type,
                        uuid: actor.uuid,
                        tokenId: token?.id ?? null,
                        linked: token ? token.actorLink : true,
                        user: game.users.get(userId)?.name ?? userId,
                        scrolling: foundry.utils.deepClone(options?.scrollingTextData ?? null),
                        change: foundry.utils.deepClone(change),
                        ts,
                    };
                });
            },
        );
    }

    if (cfg.item) {
        on(
            "updateItem",
            /** @param {any} item @param {any} change @param {any} options @param {string} userId */
            (item, change, options, userId) => {
                safeLog("ITEM", () => {
                    const ts = options?.modifiedTime ?? Date.now();
                    return {
                        ...rel(ts),
                        item: item.name,
                        type: item.type,
                        parentActor: item.parent?.name ?? null,
                        parentUuid: item.parent?.uuid ?? null,
                        user: game.users.get(userId)?.name ?? userId,
                        scrolling: foundry.utils.deepClone(options?.scrollingTextData ?? null),
                        change: foundry.utils.deepClone(change),
                        ts,
                    };
                });
            },
        );
    }

    if (cfg.effect) {
        on(
            "updateActiveEffect",
            /** @param {any} effect @param {any} change @param {any} options @param {string} userId */
            (effect, change, options, userId) => {
                safeLog("EFFECT", () => {
                    const ts = options?.modifiedTime ?? Date.now();
                    return {
                        ...rel(ts),
                        effect: effect.name,
                        parentActor: effect.parent?.name ?? null,
                        parentUuid: effect.parent?.uuid ?? null,
                        user: game.users.get(userId)?.name ?? userId,
                        scrolling: foundry.utils.deepClone(options?.scrollingTextData ?? null),
                        change: foundry.utils.deepClone(change),
                        ts,
                    };
                });
            },
        );
    }

    if (cfg.fear) {
        on(
            "updateSetting",
            /** @param {any} setting @param {any} _value @param {any} _options @param {string} userId */
            (setting, _value, _options, userId) => {
                if (setting.key !== cfg.fearKey) return;
                safeLog("FEAR", () => {
                    const ts = Date.now();
                    return {
                        ...rel(ts),
                        key: setting.key,
                        value: setting.value,
                        user: game.users.get(userId)?.name ?? userId,
                        ts,
                    };
                });
            },
        );
    }

    console.info(`=== ${MODULE_ID} spy active ===`, cfg);
    if (cfg.notify && globalThis.ui?.notifications) {
        ui.notifications.info(`${MODULE_ID}: Hook spy active (check F12 Console).`);
    }
    return true;
}

/**
 * Toggle the hook spy on or off (GM-only).
 * @param {SpyConfig} [userConfig={}]
 * @returns {boolean} True if now active, false if stopped.
 */
export function toggleSpy(userConfig = {}) {
    if (isSpyActive()) {
        stopSpy({ notify: userConfig.notify ?? true });
        return false;
    }
    return startSpy(userConfig);
}

/** @type {Array<{ category: string, [key: string]: unknown }>} */
let spyLog = [];

/**
 * Safely serialize, store in memory, and log a spy payload.
 * @param {string} label - Log category label (e.g., "CHAT", "ACTOR").
 * @param {() => Record<string, unknown>} fn - Producer returning the log payload.
 * @returns {void}
 */
function safeLog(label, fn) {
    try {
        const payload = fn();
        spyLog.push({ category: label, ...payload });
        console.log(`[${MODULE_ID}-spy ${label}]`, payload);
    } catch (err) {
        console.warn(`[${MODULE_ID}-spy ${label}] Failed to serialize event:`, err);
    }
}

/**
 * Return the collected spy entries in chronological order.
 * @returns {Array<{ category: string, [key: string]: unknown }>}
 */
export function getSpyLog() {
    return [...spyLog];
}

/**
 * Clear all collected spy entries from memory.
 * @returns {void}
 */
export function clearSpyLog() {
    spyLog = [];
    console.info(`=== ${MODULE_ID} spy log cleared ===`);
}

/**
 * Copy all collected spy entries to the clipboard as formatted JSON.
 * @returns {Promise<boolean>}
 */
export async function copySpyLog() {
    const json = JSON.stringify(spyLog, null, 2);
    try {
        if (game.clipboard?.copyPlainText) {
            await game.clipboard.copyPlainText(json);
        } else if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(json);
        } else {
            console.log(json);
            return false;
        }
        if (globalThis.ui?.notifications) {
            ui.notifications.info(`${MODULE_ID}: Copied ${spyLog.length} spy event(s) to clipboard.`);
        }
        return true;
    } catch (err) {
        console.warn(`[${MODULE_ID}-spy] Clipboard copy failed; logging JSON instead.`, err);
        console.log(json);
        return false;
    }
}