export const MODULE_ID = "dhteie";

/**
 * dhteie — Maintainer Configuration
 *
 * Defines WHAT is tracked and WHERE it lives in the data model.
 * Runtime toggles (enabling/disabling features or individual resources,
 * and choosing log output mode) are exposed via Foundry's native game.settings.
 */

/**
 * Resources available to scripts/features/resource-tracker.js
 *
 * Scopes:
 *   - "actor":  Tracked via preUpdateActor / updateActor on character actors.
 *   - "item":   Tracked via preUpdateItem / updateItem on embedded items matching `itemType`.
 *   - "global": Tracked via preUpdateSetting / updateSetting using `dataPath` as the setting key.
 *
 * Each entry automatically gets a world toggle setting (`track_<key>`) in Foundry's
 * Module Settings menu.
 */
export const TRACKED_RESOURCES = [
    {
        key: "hope",
        label: "Hope",
        scope: "actor",
        dataPath: "system.resources.hope.value",
        settingName: "Track Hope Changes",
        settingHint: "Log changes to character Hope in the Audit Log.",
        default: true,
    },
    {
        key: "stress",
        label: "Stress",
        scope: "actor",
        dataPath: "system.resources.stress.value",
        settingName: "Track Stress Changes",
        settingHint: "Log changes to character Stress (marked Stress) in the Audit Log.",
        default: true,
    },
    {
        key: "hitPoints",
        label: "HP",
        scope: "actor",
        dataPath: "system.resources.hitPoints.value",
        settingName: "Track HP Changes",
        settingHint: "Log changes to character Hit Points (marked HP) in the Audit Log.",
        default: true,
    },
    {
        key: "armor",
        label: "Armor",
        scope: "item",
        itemType: "armor",
        dataPath: "system.armor.current",
        settingName: "Track Armor Changes",
        settingHint: "Log changes to character Armor slots (including ActiveEffect-based armor like Bare Bones) in the Audit Log.",
        default: true,
    },
    {
        key: "focus",
        label: "Focus",
        scope: "actor",
        dataPath: "system.resources.focus.value",
        optional: true, // Only present on certain classes/subclasses (e.g., Brawler)
        settingName: "Track Focus Changes",
        settingHint: "Log changes to character Focus (for classes/subclasses that use it, e.g., Brawler) in the Audit Log.",
        default: true,
    },
    {
        key: "fear",
        label: "Fear",
        scope: "global",
        dataPath: "daggerheart.ResourcesFear",
        settingName: "Track Fear Changes",
        settingHint: "Log changes to the global GM Fear pool in the Audit Log.",
        default: true,
    },
];

/**
 * Client-scoped Foundry settings mirrored to `flags.dhteie.clientSettings` on the User document
 * (scripts/features/client-settings.js).
 */
export const MIRRORED_CLIENT_SETTINGS = [
    {
        namespace: "core",
        key: "globalPlaylistVolume",
        label: "Playlist Volume",
    },
    {
        namespace: "core",
        key: "globalAmbientVolume",
        label: "Ambient Volume",
    },
    {
        namespace: "core",
        key: "globalInterfaceVolume",
        label: "Interface Volume",
    },
    {
        namespace: "core",
        key: "chatBubbles",
        label: "Chat Bubbles",
    },
    {
        namespace: "core",
        key: "chatBubblesPan",
        label: "Pan/Focus on Speaker",
    },
];