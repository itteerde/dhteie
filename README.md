# dhteie

Lightweight, low-maintenance Foundry VTT module for a self-hosted **Daggerheart** (`daggerheart` / Foundryborne) community environment on **Foundry VTT v14+**.

## Design Principles

- **Non-blocking failure policy:** Every feature runs inside an isolated error boundary (`scripts/guard.js`). If a feature breaks after a Foundry or system update, it logs technical details for the maintainer, sends a single plain-language warning to the GM only, and pauses *itself* for the rest of the session without blocking Foundry core, Foundryborne, or other features.
- **Native settings over custom UI:** Never build custom UIs to configure data paths or rules inside Foundry—define *what* is tracked in `scripts/config.js`. Use Foundry's native `game.settings` only for simple runtime switches (enabling/disabling features, toggling known tracked resources, choosing log output mode) so GMs can adjust behavior mid-campaign without code changes.
- **Single-writer GM logging:** Only the primary active GM client (`game.users.activeGM`) writes resource audit logs to prevent duplicate entries and player permission errors. Players get `OBSERVER` ownership on the default Audit Log JournalEntry.
- **No bundler:** Plain ES modules loaded directly by Foundry; CLI-managed compendiums via `@foundryvtt/foundryvtt-cli`.

## Repository Layout

```text
module.json
package.json
README.md
.github/workflows/release.yml
scripts/
  main.js                     # Entry point, feature registration, diagnostics API
  guard.js                    # Error boundaries, deduplicated logging, diagnostics
  config.js                   # Tracked resources & mirrored client settings definitions
  features/
    resource-tracker.js       # Resource change audit log (Journal + optional Chat)
    client-settings.js        # Client-setting persistence via User flags
```

## Features

### 1. Resource Change Tracker (`resource-tracker`)
Observes configured resource changes and writes human-readable entries to a module-owned `JournalEntry` (`dhteie Resource Audit Log`, created lazily on the first logged change with `PLAYER: OBSERVER` ownership) and optionally mirrors them to chat.

- **Verified Foundryborne paths (v2.13.6 / Foundry v14.371):**
  - **Hope:** `scope: "actor"`, `dataPath: "system.resources.hope.value"`
  - **Stress:** `scope: "actor"`, `dataPath: "system.resources.stress.value"`
  - **Armor:** `scope: "item"`, `itemType: "armor"`, `dataPath: "system.armor.current"`
  - **Fear:** `scope: "global"`, `dataPath: "daggerheart.ResourcesFear"`
  - **Focus:** `scope: "actor"`, `dataPath: "system.resources.focus.value"` *(TODO: verify on a Brawler actor)*
- **Source correlation:** Listens to `createChatMessage` (`msg.system.source` + `.action-header` labels) within a 2.5s window to attribute feature-triggered updates to the **real triggering player** (rather than the GM client that relays the update) and append the feature/action name (e.g., `Adaptability — Mark Stress`).
- **Structured HTML tagging:** Each journal `<p class="dhteie-log-entry">` includes `data-*` attributes (`data-ts`, `data-actor-uuid`, `data-actor-id`, `data-resource`, `data-prev`, `data-next`, `data-delta`, `data-user-id`, `data-source-item`, `data-source-action`) so future macros can query entries for a selected linked or unlinked token.
  > **Note:** Do not manually open and save the audit journal page in Foundry's ProseMirror editor, as ProseMirror strips unknown `data-*` attributes on save.

### 2. Client Settings Persistence (`client-settings`)
Mirrors selected client-scoped core settings (volumes, chat bubbles, speaker focus) into `flags.dhteie.clientSettings` on the `User` document so dynamic host IPs (which reset browser `localStorage`) do not wipe user preferences.

## Module Settings (Native Foundry UI)

- **Enable Resource Change Tracker** (`enableResourceTracker`): Master toggle for resource logging.
- **Log to Audit Journal** (`enableJournalLog`): Toggle JournalEntry logging (default: `true`).
- **Audit Log Journal ID (Optional)** (`auditJournalId`): Leave blank to auto-create/use `dhteie Resource Audit Log`, or paste an existing JournalEntry ID.
- **Chat Log Output** (`chatLogMode`): `"off"` (Journal only), `"gm"` (GM Whisper), or `"public"`.
- **Track \<Resource\>** (`track_<key>`): Auto-generated boolean toggle for each entry in `TRACKED_RESOURCES`.
- **Enable Client Settings Persistence** (`enableClientSettings`): Master toggle for User-flag mirroring.

## Diagnostics & Debugging

Run in the browser console (F12 → Console):

```js
// Enable verbose debug logging for the current session
game.modules.get("dhteie").api.setDebug(true);

// Get a copy-pasteable Markdown diagnostics report
game.modules.get("dhteie").api.getDiagnostics();
```

## Reusable Console Hook Spies

Paste these into the **GM's browser console** (F12 → Console) when validating new Foundryborne data paths (e.g., subclass resources like **Focus**) or system updates.

### Actor & Chat Correlation Spy
```js
(() => {
  console.log("=== dhteie actor/chat hook spy active ===");

  Hooks.on("preUpdateActor", (actor, change, options, userId) => {
    if (actor.type !== "character") return;
    console.log("[preUpdateActor]", {
      actor: actor.name,
      by: game.users.get(userId)?.name,
      change: foundry.utils.deepClone(change),
      options: foundry.utils.deepClone(options),
    });
  });

  Hooks.on("updateActor", (actor, change, options, userId) => {
    if (actor.type !== "character") return;
    console.log("[updateActor]", {
      actor: actor.name,
      by: game.users.get(userId)?.name,
      change: foundry.utils.deepClone(change),
      options: foundry.utils.deepClone(options),
    });
  });

  Hooks.on("createChatMessage", (msg, options, userId) => {
    console.log("[createChatMessage]", {
      speaker: msg.speaker?.alias,
      by: game.users.get(userId)?.name,
      source: msg.system?.source ?? null,
      flags: msg.flags?.daggerheart ?? null,
      contentPreview: msg.content?.slice(0, 120),
      time: new Date(msg.timestamp).toISOString(),
    });
  });
})();
```

### Item Spy (Armor, Weapons, Features)
```js
(() => {
  console.log("=== dhteie item hook spy active ===");

  Hooks.on("preUpdateItem", (item, change, options, userId) => {
    console.log("[preUpdateItem]", {
      item: item.name,
      type: item.type,
      parentActor: item.parent?.name ?? null,
      parentUuid: item.parent?.uuid ?? null,
      by: game.users.get(userId)?.name,
      change: foundry.utils.deepClone(change),
      options: foundry.utils.deepClone(options),
    });
  });

  Hooks.on("updateItem", (item, change, options, userId) => {
    console.log("[updateItem]", {
      item: item.name,
      type: item.type,
      parentActor: item.parent?.name ?? null,
      parentUuid: item.parent?.uuid ?? null,
      by: game.users.get(userId)?.name,
      change: foundry.utils.deepClone(change),
      options: foundry.utils.deepClone(options),
    });
  });
})();
```

### World Setting Spy (Fear & Global Resources)
```js
(() => {
  console.log("=== dhteie setting hook spy active ===");

  Hooks.on("preUpdateSetting", (setting, change, options, userId) => {
    console.log("[preUpdateSetting]", {
      key: setting.key,
      prevValue: setting.value,
      change: foundry.utils.deepClone(change),
      by: game.users.get(userId)?.name,
    });
  });

  Hooks.on("updateSetting", (setting, value, options, userId) => {
    console.log("[updateSetting]", {
      key: setting.key,
      newValue: setting.value,
      by: game.users.get(userId)?.name,
    });
  });
})();
```

### Quick One-Liners
```js
// Inspect the last chat message's full structure
(() => { const m = game.messages.contents.at(-1); console.log({ system: m.system, flags: m.flags, content: m.content }); })();

// List all registered Foundryborne settings
[...game.settings.settings.keys()].filter(k => k.startsWith("daggerheart."));

// List all registered Foundry core settings
[...game.settings.settings.keys()].filter(k => k.startsWith("core."));

// Temporarily print every hook name fired (turn off immediately after)
CONFIG.debug.hooks = true;
CONFIG.debug.hooks = false;
```

## Pending / Next Steps

- Verify the exact **Focus** data path on a Brawler actor and update `scripts/config.js`.
- Verify all `MIRRORED_CLIENT_SETTINGS` keys exist in Foundry v14+.
- Run live end-to-end validation of **Hope**, **Stress** (via a feature), **Armor**, and **Fear** logging into `dhteie Resource Audit Log`.