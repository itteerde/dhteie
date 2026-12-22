# dhteie — DH Extensions

Lightweight table adjustments, resource change tracking, client-settings persistence, and curated macro compendiums for **Daggerheart / Foundryborne** on Foundry VTT v14+.

Designed with a non-blocking, fail-safe architecture (`guard.js`): if a Foundry or system update breaks a specific feature, only that feature pauses itself and logs a warning without disrupting gameplay.

---

## Installation

Install `dhteie` directly in Foundry VTT using the Manifest URL:

1. Open **Foundry VTT** → **Add-on Modules** → **Install Module**.
2. Paste the following URL into the **Manifest URL** field at the bottom:
   ```text
   https://github.com/itteerde/dhteie/releases/latest/download/module.json
   ```
3. Click **Install**.
4. Open your Daggerheart world, go to **Game Settings** → **Manage Modules**, enable **DH Extensions**, and save.

*Note: Future updates can be installed directly via Foundry's **Update** button on the Add-on Modules screen.*

### Compatibility
* **Foundry VTT:** v14+ (verified on v14.371)
* **System:** `daggerheart` (Foundryborne; verified on v2.13.6)

---

## Features

### 1. Resource Change Tracker (`resource-tracker`)
Automatically logs changes to core resources into a dedicated Foundry Journal Entry (`dhteie Resource Audit Log`, organized by date) using the active GM client. Because it tracks values via a `lastKnownValues` cache on `update*` hooks rather than `preUpdate*` hooks, it reliably captures **both GM- and player-initiated updates**.

Tracked resources (individually toggleable in **Module Settings**):
* **Hope** (`system.resources.hope.value`)
* **Stress** (`system.resources.stress.value`)
* **Focus** (`system.resources.focus.value` — optional class resource, e.g., Brawler)
* **Armor** (`Item` type `armor`, plus `ActiveEffect`-based armor such as the *Bare Bones* domain card)
* **Fear** (global setting `daggerheart.ResourcesFear`)

Each logged entry stores structured `data-*` attributes (`data-actor-uuid`, `data-resource`, `data-ts`) and correlates nearby chat action messages when available.

### 2. Client Settings Persistence (`client-settings`)
Mirrors client-scoped Foundry settings to the `User` document (`flags.dhteie.clientSettings`) so preferences aren't lost when players connect from a dynamic IP/hostname (where browser `localStorage` resets).

Currently mirrored settings:
* `core.globalPlaylistVolume`
* `core.globalAmbientVolume`
* `core.globalInterfaceVolume`
* `core.chatBubbles`
* `core.chatBubblesPan`

### 3. Curated Macro Compendiums
Macros are split into two compendiums based on ownership:
* **`dhteie — Player Macros`** (`PLAYER: OBSERVER`)
  * **dhteie: Resource Log Viewer** — Select one or more tokens on the canvas and run this macro to open a `DialogV2` window showing all logged resource changes for those tokens' actors (supports both linked and unlinked tokens), sorted newest-first.
* **`dhteie — GM Macros`** (`PLAYER: NONE`)
  * Reserved for GM-only utilities.

---

## Configuration

All configuration uses native Foundry settings (**Game Settings** → **Configure Settings** → **DH Extensions**):
* Toggle the Resource Change Tracker on/off globally or per resource (`Hope`, `Stress`, `Focus`, `Armor`, `Fear`).
* Optionally specify a custom Audit Log Journal ID (`auditJournalId`); otherwise, `dhteie` creates/finds one automatically via the `flags.dhteie.isAuditLog` flag.

---

## Troubleshooting & Diagnostics

Run the following in the **GM's browser console** (F12 → Console) to check module health and feature status:

```js
// View module version, Foundry/system versions, and feature status (active/paused)
game.modules.get("dhteie").api.getDiagnostics();

// Enable/disable verbose debug logging for the current session
game.modules.get("dhteie").api.setDebug(true);
```

### Quick Spy Hooks (for System Updates)
If a Foundryborne update changes a resource path, you can inspect live updates in the GM console:

```js
// Actor resources (Hope, Stress, Focus)
Hooks.on("updateActor", (actor, change, _opt, userId) => {
  if (actor.type !== "character") return;
  console.log("[updateActor]", actor.name, game.users.get(userId)?.name, foundry.utils.deepClone(change));
});

// Item resources (Normal Armor, etc.)
Hooks.on("updateItem", (item, change, _opt, userId) => {
  console.log("[updateItem]", item.name, item.type, item.parent?.name, foundry.utils.deepClone(change));
});

// ActiveEffect resources (e.g., Bare Bones armor)
Hooks.on("updateActiveEffect", (effect, change, _opt, userId) => {
  console.log("[updateActiveEffect]", effect.name, effect.parent?.name, foundry.utils.deepClone(change));
});
```

---

## Development

### Prerequisites
* Node.js (v22+)
* `@foundryvtt/foundryvtt-cli` (installed via `npm install`)

### Project Layout
```text
module.json                # Foundry module manifest
scripts/
  main.js                  # Entry point & API registration
  config.js                # Resource data paths & mirrored settings keys
  guard.js                 # Non-blocking error boundary per feature
  features/
    resource-tracker.js    # Audit log tracking & Journal writer
    client-settings.js     # User-flag mirroring for core client settings
src/packs/
  player-macros/           # Editable YAML macro sources
  gm-macros/
packs/                     # Compiled LevelDB packs (gitignored; built on release)
```

### Compendium Macro Workflow (CLI)
Macros are stored as `.yml` source files under `src/packs/` and compiled into LevelDB packs under `packs/` using `@foundryvtt/foundryvtt-cli`.

```bash
# Compile YAML sources -> LevelDB packs
npm run packs:pack
# Or individually:
npm run packs:pack:player
npm run packs:pack:gm

# Extract LevelDB packs -> YAML sources (after editing inside Foundry UI)
npm run packs:unpack
# Or individually:
npm run packs:unpack:player
npm run packs:unpack:gm
```

Generate IDs for new entries with
```txt
node -e 'const c="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"; console.log(Array.from({length:16},()=>c[Math.floor(Math.random()*c.length)]).join(""))'
```

### Releasing
Releases are automated via GitHub Actions (`.github/workflows/release.yml`). Pushing a version tag compiles the packs, builds `dhteie.zip`, and uploads both `dhteie.zip` and `module.json` to the GitHub Release.

1. Update `"version"` in `module.json` and `package.json`, then commit the change.
2. Create and push the matching tag (adjusted for versions):
   ```bash
   git tag v0.0.1
   git push origin v0.0.1
   ```

To test locally
```js
(async () => {
  const mod = game.modules.get("dhteie");
  console.log("API:", Object.keys(mod?.api ?? {}));
  console.log("Diagnostics:", mod?.api?.getDiagnostics?.());

  for (const name of ["player-macros", "gm-macros"]) {
    const pack = game.packs.get(`dhteie.${name}`);
    const docs = pack ? await pack.getDocuments() : [];
    console.log(name, { exists: !!pack, count: docs.length, names: docs.map(d => d.name) });
  }
})();
```

To build locally
```txt
npm run release:local
```
creates the zip that can directly used locally to replace the module for testing etc (should work for Windows and Linux).