/**
 * dhteie — Resource Change Tracker (Audit Log)
 *
 * Observes configured resource changes via Foundry hooks and logs:
 *   who changed what, from -> to, delta, and correlated feature/action source.
 *
 * Only the single active GM client (game.users.activeGM) writes logs to prevent
 * duplicate entries and player permission errors.
 * Never mutates core or Foundryborne actor/system data.
 */

import { guardFeature, reportDegraded, logDebug } from "../guard.js";
import { MODULE_ID, TRACKED_RESOURCES } from "../config.js";

const FEATURE_ID = "resource-tracker";
const JOURNAL_NAME = "dhteie Resource Audit Log";
const TRACKED_ACTOR_TYPES = new Set(["character", "adversary", "environment"]);
const CORRELATION_WINDOWS_MS = {
    dualityRoll: 180_000,
    adversaryRoll: 180_000,
    abilityUse: 60_000,
    default: 4_000,
};
const DEFER_CORRELATION_MS = 150;

/** @type {Array<{ key: string, label: string, scope: string, dataPath: string }>} */
let verifiedActorResources = [];

/** @type {Array<{ key: string, label: string, scope: string, itemType: string, dataPath: string }>} */
let itemResources = [];

/** @type {Array<{ key: string, label: string, scope: string, dataPath: string }>} */
let verifiedGlobalResources = [];

/**
 * Recent chat messages keyed by actor UUID (for correlating feature/action triggers).
 * @type {Map<string, { ts: number, userId: string, userName: string, actorName: string, itemId: string, actionId: string, title: string, label: string, msgType: string }>}
 */
const recentChatByActor = new Map();

/** @type {Map<string, object>} Recent chat messages keyed by target actor UUID (for attacks hitting another actor) */
const recentChatByTarget = new Map();

/** @type {object | null} Most recent dualityRoll entry (for correlating global Fear gains) */
let lastDualityRoll = null;

/** @type {object | null} Most recent chat entry that can explain a Fear gain or spend */
let lastFearTrigger = null;

/**
 * True for actor types whose resource changes should be tracked.
 * @param {Actor | null | undefined} actor
 * @returns {boolean}
 */
function isTrackedActorType(actor) {
    return actor?.documentName === "Actor" && TRACKED_ACTOR_TYPES.has(actor.type);
}

/**
 * Register native Foundry world settings for this feature during `init`.
 */
export function initResourceTracker() {
    game.settings.register(MODULE_ID, "enableResourceTracker", {
        name: "Enable Resource Change Tracker",
        hint: "Log changes to tracked resources (Hope, Stress, HP, Armor, Focus, Fear).",
        scope: "world",
        config: true,
        type: Boolean,
        default: true,
    });

    game.settings.register(MODULE_ID, "enableJournalLog", {
        name: "Log to Audit Journal",
        hint: "Persist resource changes to the module-owned JournalEntry (readable by players as Observer).",
        scope: "world",
        config: true,
        type: Boolean,
        default: true,
    });

    game.settings.register(MODULE_ID, "auditJournalId", {
        name: "Audit Log Journal ID (Optional)",
        hint: "Leave blank to auto-create/use 'dhteie Resource Audit Log'. Paste an existing JournalEntry ID to log into it instead.",
        scope: "world",
        config: true,
        type: String,
        default: "",
    });

    game.settings.register(MODULE_ID, "chatLogMode", {
        name: "Chat Log Output",
        hint: "Optionally mirror resource changes to chat in addition to the Journal.",
        scope: "world",
        config: true,
        type: String,
        choices: {
            "off": "Off (Journal only)",
            "gm": "GM Whisper (Chat)",
            "public": "Public (Chat)",
        },
        default: "off",
    });

    for (const res of TRACKED_RESOURCES) {
        game.settings.register(MODULE_ID, res.settingKey ?? `track_${res.key}`, {
            name: res.settingName ?? `Track ${res.label}`,
            hint: res.settingHint ?? `Log changes to ${res.label} (${res.dataPath}).`,
            scope: "world",
            config: true,
            type: Boolean,
            default: res.default ?? true,
        });
    }
}

/**
 * Verify configured resource paths exist on the running Foundryborne system
 * before attaching hooks.
 */
export function checkResourceTracker() {
    const actorResources = TRACKED_RESOURCES.filter((r) => r.scope === "actor");
    itemResources = TRACKED_RESOURCES.filter((r) => r.scope === "item");
    const globalResources = TRACKED_RESOURCES.filter((r) => r.scope === "global");

    const missing = [];

    // 1. Verify actor-scoped paths against a sample character actor
    const sampleActor = game.actors?.find((a) => a.type === "character");
    if (!sampleActor) {
        logDebug(FEATURE_ID, "No character actor found for startup check; enabling actor resources lazily.");
        verifiedActorResources = actorResources;
    } else {
        verifiedActorResources = [];
        for (const res of actorResources) {
            if (res.optional) {
                verifiedActorResources.push(res);
                continue;
            }
            if (foundry.utils.getProperty(sampleActor, res.dataPath) === undefined) {
                missing.push(`${res.label} (${res.dataPath})`);
            } else {
                verifiedActorResources.push(res);
            }
        }
    }

    // 2. Verify global setting keys
    verifiedGlobalResources = [];
    for (const res of globalResources) {
        if (game.settings.settings.has(res.dataPath)) {
            verifiedGlobalResources.push(res);
        } else {
            missing.push(`${res.label} (${res.dataPath})`);
        }
    }

    if (
        verifiedActorResources.length === 0 &&
        itemResources.length === 0 &&
        verifiedGlobalResources.length === 0
    ) {
        reportDegraded(
            FEATURE_ID,
            "None of the configured resource paths matched the current system data model.",
            `Missing paths: ${missing.join(", ")}`,
            "disabled"
        );
        return { ok: false };
    }

    if (missing.length > 0) {
        console.warn(
            `[${MODULE_ID} | ${FEATURE_ID}] Skipping unverified resource path(s): ${missing.join(", ")}`
        );
    }

    attachHooks();
    return { ok: true };
}

/** @type {Map<string, number>} Last known values keyed by `${scope}:${docUuidOrId}:${resourceKey}` */
const lastKnownValues = new Map();

function seedInitialValues() {
    // Seed tracked world actor resources (characters, adversaries, environments)
    for (const actor of game.actors ?? []) {
        if (!isTrackedActorType(actor)) continue;
        for (const res of verifiedActorResources) {
            const val = foundry.utils.getProperty(actor, res.dataPath);
            if (typeof val === "number") {
                lastKnownValues.set(`actor:${actor.uuid}:${res.key}`, val);
            }
        }
        for (const item of actor.items ?? []) {
            for (const res of itemResources) {
                if (item.type !== res.itemType) continue;
                const val = foundry.utils.getProperty(item, res.dataPath);
                if (typeof val === "number") {
                    lastKnownValues.set(`item:${item.uuid}:${res.key}`, val);
                }
            }
            for (const effect of item.effects ?? []) {
                const armorChange = effect.system?.changes?.find((c) => c.type === "armor");
                if (armorChange && typeof armorChange.value?.current === "number") {
                    lastKnownValues.set(`effect:${effect.uuid}:armor`, armorChange.value.current);
                }
            }
        }
    }

    // Seed global settings (Fear)
    for (const res of verifiedGlobalResources) {
        const val = Number(game.settings.get(res.dataPath.split(".")[0], res.dataPath.split(".").slice(1).join(".")));
        if (!Number.isNaN(val)) {
            lastKnownValues.set(`global:${res.dataPath}:${res.key}`, val);
        }
    }
}

function attachHooks() {
    if (isActiveGM()) {
        seedInitialValues();
    }

    // --- Correlate feature/action chat messages (for attribution & cause hints) ---
    Hooks.on("createChatMessage", (msg, _options, userId) => {
        guardFeature(FEATURE_ID, "createChatMessage", () => {
            if (!isActiveGM()) return;

            const source = msg.system?.source ?? {};
            const speakerActorId = msg.speaker?.actor;
            const actorUuid =
                source.actor ||
                (speakerActorId ? game.actors.get(speakerActorId)?.uuid : "") ||
                "";

            if (!actorUuid) return;

            const ts = msg.timestamp ?? Date.now();
            const { title: htmlTitle, label } = extractActionLabels(msg.content);
            let title = htmlTitle || msg.system?.title?.trim() || "";

            const sourceActorDoc = fromUuidSync(actorUuid);
            // Resolve item name from the actor if the chat message didn't provide a title
            if (!title && source.item) {
                title = sourceActorDoc?.items?.get(source.item)?.name ?? "";
            }

            // Build the entry for this message
            let entry = {
                ts,
                userId,
                userName: game.users.get(userId)?.name ?? "Unknown",
                actorName: sourceActorDoc?.name ?? msg.speaker?.alias ?? "",
                itemId: source.item ?? "",
                actionId: source.action ?? "",
                title,
                label,
                msgType: msg.type ?? "",
            };
            if (entry.msgType === "dualityRoll") {
                lastDualityRoll = entry;
            }

            // If this is a damage-summary systemMessage with no rich source of its own,
            // inherit attribution from the attacker's recent dualityRoll / adversaryRoll.
            const prev = recentChatByActor.get(actorUuid);
            const hasRichSource = Boolean(source.item || source.action || title || label);
            const isRollMessage = (t) =>
                t === "dualityRoll" || t === "adversaryRoll" || t === "abilityUse";
            if (hasRichSource || isRollMessage(entry.msgType)) {
                lastFearTrigger = entry;
            }

            if (
                !hasRichSource &&
                isRollMessage(prev?.msgType) &&
                Math.abs(ts - prev.ts) <= (CORRELATION_WINDOWS_MS[prev.msgType] ?? CORRELATION_WINDOWS_MS.default)
            ) {
                entry = { ...prev, ts };
            } else {
                recentChatByActor.set(actorUuid, entry);
            }

            // 1. Index by msg.system.targets (when players DID target cleanly on the roll)
            const targets = Array.isArray(msg.system?.targets) ? msg.system.targets : [];
            for (const t of targets) {
                const targetActorUuid =
                    t?.actorUuid ||
                    (typeof t?.actorId === "string" && t.actorId.startsWith("Actor.") ? t.actorId : "") ||
                    (t?.actorId ? game.actors.get(t.actorId)?.uuid : "") ||
                    (t?.id ? canvas.tokens?.get(t.id)?.actor?.uuid : "") ||
                    "";
                if (targetActorUuid) {
                    recentChatByTarget.set(targetActorUuid, entry);
                }
            }

            // 2. Index by data-token inside damage-summary HTML (handles GM switching targets/selected!)
            if (msg.content?.includes("data-token=")) {
                const doc = new DOMParser().parseFromString(msg.content, "text/html");
                for (const el of doc.querySelectorAll("[data-token]")) {
                    const tokenId = el.getAttribute("data-token");
                    const tokenActorUuid = tokenId ? canvas.tokens?.get(tokenId)?.actor?.uuid : "";
                    if (tokenActorUuid) {
                        recentChatByTarget.set(tokenActorUuid, entry);
                    }
                }
            }
        });
    });

    // --- Actor-scoped resources (Hope, Stress, HP, Focus) ---
    Hooks.on("updateActor", (actor, change, options, userId) => {
        guardFeature(FEATURE_ID, "updateActor", () => {
            if (!isActiveGM()) return;
            if (!game.settings.get(MODULE_ID, "enableResourceTracker")) return;
            if (!isTrackedActorType(actor)) return;

            const expanded = foundry.utils.expandObject(change);
            const ts = options?.modifiedTime ?? Date.now();
            const userName = game.users.get(userId)?.name ?? "Unknown";

            for (const res of verifiedActorResources) {

                if (!game.settings.get(MODULE_ID, `track_${res.key}`)) continue;

                const changedVal = foundry.utils.getProperty(expanded, res.dataPath);
                if (changedVal === undefined) continue;

                const nextVal = foundry.utils.getProperty(actor, res.dataPath);
                if (typeof nextVal !== "number") continue;

                const cacheKey = `actor:${actor.uuid}:${res.key}`;
                let prevVal = lastKnownValues.get(cacheKey);
                lastKnownValues.set(cacheKey, nextVal);

                if (typeof prevVal !== "number") {
                    const deltaHint = extractScrollingDelta(options?.scrollingTextData, res.label);
                    console.log("[dhteie-first-sight]", { label: res.label, deltaHint, nextVal });
                    if (deltaHint !== null) {
                        prevVal = nextVal - deltaHint;
                    } else {
                        continue; // First sight with no delta hint; seeded now for subsequent updates
                    }
                }

                if (nextVal === prevVal) continue;

                emitWithCorrelation(actor, ts, {
                    ts,
                    resource: res,
                    prevVal,
                    nextVal,
                    actor,
                    userId,
                    userName,
                });
            }
        });
    });

    // --- Item-scoped resources (Armor) ---
    Hooks.on("updateItem", (item, change, options, userId) => {
        guardFeature(FEATURE_ID, "updateItem", () => {
            if (!isActiveGM()) return;
            if (!game.settings.get(MODULE_ID, "enableResourceTracker")) return;
            const actor = item.parent;
            if (!isTrackedActorType(actor)) return;

            const expanded = foundry.utils.expandObject(change);
            const ts = options?.modifiedTime ?? Date.now();
            const userName = game.users.get(userId)?.name ?? "Unknown";

            for (const res of itemResources) {
                if (item.type !== res.itemType) continue;
                if (!game.settings.get(MODULE_ID, `track_${res.key}`)) continue;

                const changedVal = foundry.utils.getProperty(expanded, res.dataPath);
                if (changedVal === undefined) continue;

                const nextVal = foundry.utils.getProperty(item, res.dataPath);
                if (typeof nextVal !== "number") continue;

                const cacheKey = `item:${item.uuid}:${res.key}`;
                let prevVal = lastKnownValues.get(cacheKey);
                lastKnownValues.set(cacheKey, nextVal);

                if (typeof prevVal !== "number") {
                    const deltaHint = extractScrollingDelta(options?.scrollingTextData, res.label);
                    if (deltaHint !== null) {
                        prevVal = nextVal - deltaHint;
                    } else {
                        continue;
                    }
                }

                if (nextVal === prevVal) continue;

                emitWithCorrelation(actor, ts, {
                    ts,
                    resource: res,
                    prevVal,
                    nextVal,
                    actor,
                    userId,
                    userName,
                });
            }
        });
    });

    // --- Global resources (Fear) ---
    Hooks.on("updateSetting", (setting, _value, _options, userId) => {
        guardFeature(FEATURE_ID, "updateSetting", () => {
            if (!isActiveGM()) return;
            if (!game.settings.get(MODULE_ID, "enableResourceTracker")) return;

            const res = verifiedGlobalResources.find((r) => r.dataPath === setting.key);
            if (!res || !game.settings.get(MODULE_ID, `track_${res.key}`)) return;

            const nextVal = Number(setting.value);
            if (Number.isNaN(nextVal)) return;

            const cacheKey = `global:${setting.key}:${res.key}`;
            const prevVal = lastKnownValues.get(cacheKey);
            lastKnownValues.set(cacheKey, nextVal);

            if (typeof prevVal !== "number" || nextVal === prevVal) return;

            const ts = Date.now();
            const isGain = nextVal > prevVal;
            const correlated =
                (lastFearTrigger && Math.abs(ts - lastFearTrigger.ts) <= 5000
                    ? lastFearTrigger
                    : null) ??
                (isGain && lastDualityRoll && Math.abs(ts - lastDualityRoll.ts) <= 5000
                    ? lastDualityRoll
                    : null);

            emitResourceEntry({
                ts,
                resource: res,
                prevVal,
                nextVal,
                actor: null,
                userId,
                userName: game.users.get(userId)?.name ?? "Unknown",
                sourceUser: correlated?.userName ?? "",
                sourceActor: correlated?.actorName ?? "",
                sourceItem: correlated?.itemId ?? "",
                sourceAction: correlated?.actionId ?? "",
                sourceLabel: formatSourceLabel(correlated),
            });
        });
    });

    // --- ActiveEffect-scoped Armor (e.g., Bare Bones domain card) ---
    Hooks.on("updateActiveEffect", (effect, change, options, userId) => {
        guardFeature(FEATURE_ID, "updateActiveEffect", () => {
            if (!isActiveGM()) return;
            if (!game.settings.get(MODULE_ID, "enableResourceTracker")) return;
            if (!game.settings.get(MODULE_ID, "track_armor")) return;

            // Resolve owning tracked actor: either directly on Actor, or Actor -> Item -> ActiveEffect
            const parent = effect.parent;
            const actor =
                parent?.documentName === "Actor"
                    ? parent
                    : parent?.documentName === "Item"
                        ? parent.parent
                        : null;

            if (!isTrackedActorType(actor)) return;

            const armorChange = change?.system?.changes?.find?.((c) => c.type === "armor");
            if (!armorChange || typeof armorChange.value?.current !== "number") return;

            const nextVal = armorChange.value.current;
            const cacheKey = `effect:${effect.uuid}:armor`;
            let prevVal = lastKnownValues.get(cacheKey);
            lastKnownValues.set(cacheKey, nextVal);

            const resource = itemResources.find((r) => r.key === "armor") ?? {
                key: "armor",
                label: "Armor",
            };

            if (typeof prevVal !== "number") {
                const deltaHint = extractScrollingDelta(options?.scrollingTextData, resource.label);
                if (deltaHint !== null) {
                    prevVal = nextVal - deltaHint;
                } else {
                    return;
                }
            }

            if (nextVal === prevVal) return;

            const ts = options?.modifiedTime ?? Date.now();

            emitWithCorrelation(actor, ts, {
                ts,
                resource,
                prevVal,
                nextVal,
                actor,
                userId,
                userName: game.users.get(userId)?.name ?? "Unknown",
                sourceItem: parent?.documentName === "Item" ? parent.id : effect.id,
                sourceLabel: effect.name,
            });
        });
    });
}

/**
 * Parse a numeric delta from Foundryborne's options.scrollingTextData
 * (e.g. [{ text: "Stress +1" }] or [{ text: "Hit Points +1" }] -> 1)
 * to recover prevVal on first sight.
 * @param {Array<{ text?: string }> | undefined} scrollingTextData
 * @param {string} label
 * @returns {number | null}
 */
function extractScrollingDelta(scrollingTextData, label) {
    if (!Array.isArray(scrollingTextData)) return null;
    const aliases = label === "HP" ? ["HP", "Hit Points"] : [label];
    for (const alias of aliases) {
        const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`^${escaped}\\s*([+-]\\d+)$`, "i");
        for (const entry of scrollingTextData) {
            const match = entry?.text?.trim().match(re);
            if (match) return Number(match[1]);
        }
    }
    return null;
}

const FRESH_MATCH_MS = 200;

/**
 * Helper to resolve chat correlation, waiting briefly if the chat message
 * hasn't arrived yet (e.g., updateActor firing ~20-50ms before abilityUse).
 */
function emitWithCorrelation(actor, ts, baseEntry) {
    const immediate = findCorrelatedChat(actor.uuid, ts);
    if (immediate && Math.abs(ts - immediate.ts) <= FRESH_MATCH_MS) {
        emitResourceEntry({
            ...baseEntry,
            sourceUser: immediate.userName ?? "",
            sourceActor: immediate.actorName ?? "",
            sourceItem: immediate.itemId || baseEntry.sourceItem || "",
            sourceAction: immediate.actionId ?? "",
            sourceLabel: formatSourceLabel(immediate) || baseEntry.sourceLabel || "",
        });
        return;
    }

    setTimeout(() => {
        guardFeature(FEATURE_ID, "deferredEmit", () => {
            const delayed = findCorrelatedChat(actor.uuid, ts);
            emitResourceEntry({
                ...baseEntry,
                sourceUser: delayed?.userName ?? "",
                sourceActor: delayed?.actorName ?? "",
                sourceItem: delayed?.itemId || baseEntry.sourceItem || "",
                sourceAction: delayed?.actionId ?? "",
                sourceLabel: formatSourceLabel(delayed) || baseEntry.sourceLabel || "",
            });
        });
    }, DEFER_CORRELATION_MS);
}

/**
 * Parse title and action label from a Foundryborne action chat message HTML.
 * @param {string} html
 * @returns {{ title: string, label: string }}
 */
function extractActionLabels(html) {
    if (!html) return { title: "", label: "" };
    try {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const title = doc.querySelector(".action-header .title")?.textContent?.trim() ?? "";
        const label = doc.querySelector(".action-header .label")?.textContent?.trim() ?? "";
        return { title, label };
    } catch {
        return { title: "", label: "" };
    }
}

const isSaveOrReactionRoll = (entry) =>
    entry?.title === "Reaction Roll" ||
    entry?.title === "Agility Roll" ||
    entry?.title === "Strength Roll" ||
    entry?.title === "Finesse Roll" ||
    entry?.title === "Instinct Roll" ||
    entry?.title === "Presence Roll" ||
    entry?.title === "Knowledge Roll";

/**
 * Find a recent chat message for this actor (as attacker OR as target)
 * using a type-aware correlation window.
 * Prefers a non-save target hit (e.g., Fireball damage-summary) over the
 * target's own Reaction/Trait save roll.
 * @param {string} actorUuid
 * @param {number} ts
 */
function findCorrelatedChat(actorUuid, ts) {
    const asActor = recentChatByActor.get(actorUuid);
    const asTarget = recentChatByTarget.get(actorUuid);

    const inWindow = (entry) => {
        if (!entry) return false;
        const windowMs =
            CORRELATION_WINDOWS_MS[entry.msgType] ?? CORRELATION_WINDOWS_MS.default;
        return Math.abs(ts - entry.ts) <= windowMs;
    };

    const validActor = inWindow(asActor) ? asActor : null;
    const validTarget = inWindow(asTarget) ? asTarget : null;

    if (validTarget && validActor && isSaveOrReactionRoll(validActor)) {
        return validTarget;
    }

    if (validActor && validTarget) {
        return validTarget.ts >= validActor.ts ? validTarget : validActor;
    }
    return validTarget ?? validActor ?? null;
}

/**
 * Format the correlated source label for human-readable output.
 * @param {{ title: string, label: string } | null} correlated
 * @returns {string}
 */
function formatSourceLabel(correlated) {
    if (!correlated) return "";
    if (correlated.title && correlated.label) {
        return `${correlated.title} — ${correlated.label}`;
    }
    return correlated.title || correlated.label || "";
}

/**
 * Format text + data attributes and dispatch to Journal / Chat.
 */
function emitResourceEntry({
    ts,
    resource,
    prevVal,
    nextVal,
    actor,
    userId,
    userName,
    sourceUser,
    sourceActor,
    sourceItem,
    sourceAction,
    sourceLabel,
}) {
    const delta = nextVal - prevVal;
    const deltaStr = delta > 0 ? `+${delta}` : `${delta}`;
    const subject = actor ? `${actor.name}: ` : "";

    const displayUser = sourceUser || userName;
    const whoPart =
        sourceActor && sourceActor !== actor?.name
            ? `${displayUser} (${sourceActor})`
            : displayUser;

    const sourcePart = sourceLabel ? ` — ${sourceLabel}` : "";
    const text = `${subject}${resource.label} ${prevVal} → ${nextVal} (${deltaStr}) [by ${whoPart}${sourcePart}]`;

    logDebug(FEATURE_ID, text);

    const meta = {
        ts,
        actorUuid: actor?.uuid ?? "",
        actorId: actor?.id ?? "",
        resource: resource.key,
        prev: prevVal,
        next: nextVal,
        delta,
        userId: userId ?? "",
        sourceItem: sourceItem ?? "",
        sourceAction: sourceAction ?? "",
    };

    writeAuditEntry(text, meta).catch((err) => {
        console.error(`[${MODULE_ID} | ${FEATURE_ID}] Failed to write audit entry.`, err);
    });
}

/**
 * True only for the single primary active GM client.
 * @returns {boolean}
 */
function isActiveGM() {
    return Boolean(game.user?.isGM && game.user === game.users?.activeGM);
}

/**
 * Write the audit entry to the Journal (if enabled) and/or Chat (if enabled).
 * @param {string} text
 * @param {Record<string, string | number>} meta
 */
async function writeAuditEntry(text, meta) {
    const useJournal = game.settings.get(MODULE_ID, "enableJournalLog");
    const chatMode = game.settings.get(MODULE_ID, "chatLogMode");

    if (useJournal) {
        await appendToAuditJournal(text, meta);
    }

    if (chatMode === "public") {
        await ChatMessage.create({ content: `<div class="dhteie-log">${foundry.utils.escapeHTML(text)}</div>` });
    } else if (chatMode === "gm") {
        const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
        await ChatMessage.create({
            content: `<div class="dhteie-log">${foundry.utils.escapeHTML(text)}</div>`,
            whisper: gmIds,
        });
    }
}

/**
 * Find the configured JournalEntry (if set) or auto-create the default module journal
 * with PLAYER: OBSERVER ownership.
 * @returns {Promise<JournalEntry>}
 */
async function getOrCreateAuditJournal() {
    const configuredId = game.settings.get(MODULE_ID, "auditJournalId")?.trim();
    if (configuredId) {
        const existing = game.journal.get(configuredId);
        if (existing) return existing;

        reportDegraded(
            FEATURE_ID,
            `Configured Audit Log Journal ID "${configuredId}" was not found. Falling back to the default module journal.`,
            `Missing JournalEntry ID: ${configuredId}`
        );
    }

    let journal = game.journal.find((j) => j.getFlag(MODULE_ID, "isAuditLog") === true);
    if (!journal) {
        journal = await JournalEntry.create({
            name: JOURNAL_NAME,
            ownership: {
                default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
            },
            flags: {
                [MODULE_ID]: { isAuditLog: true },
            },
        });
    }

    return journal;
}

/** @type {Promise<void>} Serializes audit journal writes so concurrent AoE updates don't clobber each other. */
let journalWriteQueue = Promise.resolve();

async function appendToAuditJournal(text, meta) {
    journalWriteQueue = journalWriteQueue
        .then(() => _appendToAuditJournalSerial(text, meta))
        .catch((err) => {
            console.error(`[${MODULE_ID} | ${FEATURE_ID}] Journal write failed.`, err);
        });
    return journalWriteQueue;
}

/**
 * Append a timestamped, data-tagged line to today's page in the audit journal.
 * @param {string} text
 * @param {Record<string, string | number>} meta
 */
async function _appendToAuditJournalSerial(text, meta) {
    const journal = await getOrCreateAuditJournal();
    const today = new Date(meta.ts).toISOString().slice(0, 10);
    const timestamp = new Date(meta.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    const esc = foundry.utils.escapeHTML;
    const attrs = [
        `data-ts="${esc(String(meta.ts))}"`,
        meta.actorUuid ? `data-actor-uuid="${esc(String(meta.actorUuid))}"` : "",
        meta.actorId ? `data-actor-id="${esc(String(meta.actorId))}"` : "",
        `data-resource="${esc(String(meta.resource))}"`,
        `data-prev="${esc(String(meta.prev))}"`,
        `data-next="${esc(String(meta.next))}"`,
        `data-delta="${esc(String(meta.delta))}"`,
        meta.userId ? `data-user-id="${esc(String(meta.userId))}"` : "",
        meta.sourceItem ? `data-source-item="${esc(String(meta.sourceItem))}"` : "",
        meta.sourceAction ? `data-source-action="${esc(String(meta.sourceAction))}"` : "",
    ]
        .filter(Boolean)
        .join(" ");

    const entryHtml = `<p class="dhteie-log-entry" ${attrs}><code>${timestamp}</code> ${esc(text)}</p>`;

    const page = journal.pages.find((p) => p.name === today);
    if (!page) {
        await journal.createEmbeddedDocuments("JournalEntryPage", [
            { name: today, type: "text", text: { content: entryHtml, format: 1 } },
        ]);
    } else {
        const existing = page.text?.content ?? "";
        await page.update({ "text.content": `${existing}\n${entryHtml}` });
    }
}