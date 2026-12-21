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
    },
    {
        key: "stress",
        label: "Stress",
        scope: "actor",
        dataPath: "system.resources.stress.value",
    },
    {
        key: "armor",
        label: "Armor",
        scope: "item",
        itemType: "armor",
        dataPath: "system.armor.current",
    },
    {
        key: "focus",
        label: "Focus",
        scope: "actor",
        dataPath: "system.resources.focus.value",
        optional: true, // Only present on certain classes/subclasses (e.g., Brawler)
    },
    {
        key: "fear",
        label: "Fear",
        scope: "global",
        dataPath: "daggerheart.ResourcesFear",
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