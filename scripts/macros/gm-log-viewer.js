import { MODULE_ID } from "../config.js";

const APP_ID = "dhteie-gm-log-viewer";
const FLAG_KEY = "gmLogViewerActors";

const DEFAULT_GM_VIEWER_CONFIG = {
    maxEntries: 60,
    width: 340,
    height: 400,
};

const { ApplicationV2 } = foundry.applications.api;
const TextEditorImpl =
    foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor;

function getAuditJournal() {
    const configuredId = game.settings.get(MODULE_ID, "auditJournalId")?.trim();
    return (
        (configuredId ? game.journal.get(configuredId) : null) ??
        game.journal.find((j) => j.getFlag(MODULE_ID, "isAuditLog") === true) ??
        null
    );
}

class DhteieGmLogViewer extends ApplicationV2 {
    static DEFAULT_OPTIONS = {
        id: APP_ID,
        tag: "div",
        window: {
            title: "Resource Log (GM)",
            icon: "fa-solid fa-scroll",
            resizable: true,
        },
        position: {
            width: DEFAULT_GM_VIEWER_CONFIG.width,
            height: DEFAULT_GM_VIEWER_CONFIG.height,
        },
    };

    /**
     * @param {typeof DEFAULT_GM_VIEWER_CONFIG} config
     * @param {object} [options={}]
     */
    constructor(config, options = {}) {
        super({
            ...options,
            position: {
                width: config.width,
                height: config.height,
                ...(options.position ?? {}),
            },
        });
        this._config = config;
        /** @type {string|null} null = All entries, "__FEAR__" = global Fear, or actor/token UUID */
        this._activeFilter = null;
        /** @type {Array<{event: string, id: number}>} */
        this._hooks = [];
        this._refreshTimer = null;
    }

    get trackedUuids() {
        const saved = game.user.getFlag(MODULE_ID, FLAG_KEY);
        return Array.isArray(saved) ? saved : [];
    }

    async setTrackedUuids(uuids) {
        const unique = [...new Set(uuids.filter(Boolean))];
        await game.user.setFlag(MODULE_ID, FLAG_KEY, unique);
        if (
            this._activeFilter &&
            this._activeFilter !== "__FEAR__" &&
            !unique.includes(this._activeFilter)
        ) {
            this._activeFilter = null;
        }
        this.render({ force: false });
    }

    async addTokens(tokens, label) {
        const uuids = [...tokens].map((t) => t?.actor?.uuid).filter(Boolean);
        if (!uuids.length) {
            ui.notifications.warn(`${MODULE_ID}: No ${label} tokens with an actor.`);
            return;
        }
        await this.setTrackedUuids([...this.trackedUuids, ...uuids]);
    }

    async _resolveActors(uuids) {
        const resolved = [];
        for (const uuid of uuids) {
            try {
                const doc = await fromUuid(uuid);
                if (doc?.documentName === "Actor") {
                    resolved.push({
                        uuid,
                        name: doc.name ?? uuid,
                        img: doc.img || "icons/svg/mystery-man.svg",
                    });
                } else {
                    resolved.push({
                        uuid,
                        name: uuid,
                        img: "icons/svg/mystery-man.svg",
                    });
                }
            } catch {
                resolved.push({
                    uuid,
                    name: uuid,
                    img: "icons/svg/mystery-man.svg",
                });
            }
        }
        return resolved;
    }

    _readEntries(journal) {
        if (!journal) return [];
        const entries = [];
        const parser = new DOMParser();

        const activeBaseId =
            this._activeFilter && this._activeFilter.startsWith("Actor.")
                ? this._activeFilter.slice("Actor.".length)
                : null;

        for (const page of journal.pages) {
            if (page.type !== "text" || !page.text?.content) continue;
            const doc = parser.parseFromString(page.text.content, "text/html");
            for (const el of doc.querySelectorAll(".dhteie-log-entry")) {
                const uuid = el.getAttribute("data-actor-uuid") || "";
                const actorId = el.getAttribute("data-actor-id") || "";
                const resource = el.getAttribute("data-resource") || "";
                const isFear = resource.toLowerCase() === "fear" || !uuid;

                let include = false;
                if (this._activeFilter === "__FEAR__") {
                    include = isFear;
                } else if (this._activeFilter) {
                    include =
                        uuid === this._activeFilter ||
                        (activeBaseId !== null && actorId === activeBaseId);
                } else {
                    // "All" shows everything in the audit journal
                    include = true;
                }

                if (!include) continue;
                entries.push({
                    date: page.name,
                    ts: Number(el.getAttribute("data-ts")) || 0,
                    html: el.innerHTML,
                });
            }
        }

        entries.sort((a, b) => b.ts - a.ts);
        return entries.slice(0, this._config.maxEntries);
    }

    async _prepareContext() {
        const uuids = this.trackedUuids;
        const actors = await this._resolveActors(uuids);
        const journal = getAuditJournal();
        const entries = this._readEntries(journal);
        return { actors, journalFound: !!journal, entries };
    }

    async _renderHTML(context) {
        const root = document.createElement("div");
        root.style.cssText =
            "display:flex; flex-direction:column; height:100%; font-size:12px; overflow:hidden; gap:4px; padding:4px;";

        // Toolbar / Drop zone
        const bar = document.createElement("div");
        bar.dataset.dropZone = "true";
        bar.style.cssText =
            "display:flex; align-items:center; gap:4px; flex-wrap:wrap; padding:4px; border:1px dashed var(--color-border-light-tertiary, #666); border-radius:4px; min-height:36px;";

        const makeChip = (label, title, active, onClick) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.textContent = label;
            btn.title = title;
            btn.style.cssText = [
                "height:26px",
                "padding:0 6px",
                "font-size:11px",
                "border-radius:4px",
                "cursor:pointer",
                "line-height:1",
                active
                    ? "background:#d97706; color:#fff; border:1px solid #f59e0b; font-weight:bold;"
                    : "background:rgba(0,0,0,0.2); color:inherit; border:1px solid #666;",
            ].join(";");
            btn.addEventListener("click", onClick);
            return btn;
        };

        // "All" filter pill (everything in the journal)
        bar.appendChild(
            makeChip(
                "All",
                "Show all logged resource changes",
                this._activeFilter === null,
                () => {
                    this._activeFilter = null;
                    this.render({ force: false });
                }
            )
        );

        // "Fear" filter pill
        bar.appendChild(
            makeChip(
                "Fear",
                "Show only global Fear changes",
                this._activeFilter === "__FEAR__",
                () => {
                    this._activeFilter =
                        this._activeFilter === "__FEAR__" ? null : "__FEAR__";
                    this.render({ force: false });
                }
            )
        );

        // Add selected / targeted tokens
        bar.appendChild(
            makeChip(
                "+ Sel",
                "Add currently selected canvas token(s) to filter strip",
                false,
                () => this.addTokens(canvas.tokens?.controlled ?? [], "selected")
            )
        );

        bar.appendChild(
            makeChip(
                "+ Tgt",
                "Add currently targeted token(s) to filter strip",
                false,
                () => this.addTokens(game.user?.targets ?? [], "targeted")
            )
        );

        // Actor thumbnails
        for (const actor of context.actors) {
            const isActive = this._activeFilter === actor.uuid;
            const wrap = document.createElement("div");
            wrap.title = `${actor.name} (click to filter, right-click to remove)`;
            wrap.style.cssText = [
                "position:relative",
                "width:28px",
                "height:28px",
                "border-radius:4px",
                "overflow:hidden",
                "cursor:pointer",
                "flex-shrink:0",
                isActive
                    ? "outline:2px solid #f59e0b; outline-offset:1px;"
                    : "border:1px solid #666;",
            ].join(";");

            const img = document.createElement("img");
            img.src = actor.img;
            img.alt = actor.name;
            img.style.cssText =
                "width:100%; height:100%; object-fit:cover; display:block;";
            wrap.appendChild(img);

            wrap.addEventListener("click", () => {
                this._activeFilter = isActive ? null : actor.uuid;
                this.render({ force: false });
            });

            wrap.addEventListener("contextmenu", (ev) => {
                ev.preventDefault();
                this.setTrackedUuids(
                    this.trackedUuids.filter((u) => u !== actor.uuid)
                );
            });

            bar.appendChild(wrap);
        }

        root.appendChild(bar);

        // Log entries area
        const list = document.createElement("div");
        list.style.cssText =
            "flex:1; overflow-y:auto; display:flex; flex-direction:column; gap:2px; padding-right:2px;";

        if (!context.journalFound) {
            list.innerHTML = `<div style="opacity:0.7; padding:6px;">No Audit Log journal found yet.</div>`;
        } else if (!context.entries.length) {
            list.innerHTML = `<div style="opacity:0.7; padding:6px;">No matching entries yet.</div>`;
        } else {
            for (const e of context.entries) {
                const row = document.createElement("div");
                row.style.cssText =
                    "padding:3px 4px; border-bottom:1px solid rgba(255,255,255,0.1); line-height:1.3; word-break:break-word;";
                row.innerHTML = `<span style="opacity:0.6; margin-right:4px;">[${foundry.utils.escapeHTML(e.date)}]</span>${e.html}`;
                list.appendChild(row);
            }
        }

        root.appendChild(list);

        // Drag & drop handlers on the whole root so dropping anywhere inside works
        root.addEventListener("dragover", (ev) => {
            ev.preventDefault();
            bar.style.borderColor = "#f59e0b";
        });
        root.addEventListener("dragleave", (ev) => {
            if (!root.contains(ev.relatedTarget)) {
                bar.style.borderColor =
                    "var(--color-border-light-tertiary, #666)";
            }
        });
        root.addEventListener("drop", async (ev) => {
            ev.preventDefault();
            bar.style.borderColor = "var(--color-border-light-tertiary, #666)";
            let data;
            try {
                data = TextEditorImpl.getDragEventData(ev);
            } catch {
                return;
            }
            if (data?.type !== "Actor" || !data?.uuid) {
                ui.notifications.warn(
                    `${MODULE_ID}: Drop an Actor (from the Actors sidebar or a Token's sheet).`
                );
                return;
            }
            await this.setTrackedUuids([...this.trackedUuids, data.uuid]);
        });

        return root;
    }

    _replaceHTML(result, content) {
        content.replaceChildren(result);
    }

    _scheduleRefresh() {
        if (this._refreshTimer) clearTimeout(this._refreshTimer);
        this._refreshTimer = setTimeout(() => {
            this._refreshTimer = null;
            if (this.rendered) this.render({ force: false });
        }, 120);
    }

    _onFirstRender(_context, _options) {
        const onPageChange = (page) => {
            const journal = getAuditJournal();
            if (!journal) return;
            if (page?.parent?.id === journal.id) {
                this._scheduleRefresh();
            }
        };

        for (const eventName of [
            "updateJournalEntryPage",
            "createJournalEntryPage",
            "deleteJournalEntryPage",
        ]) {
            const id = Hooks.on(eventName, onPageChange);
            this._hooks.push({ event: eventName, id });
        }
    }

    async _onClose(_options) {
        if (this._refreshTimer) {
            clearTimeout(this._refreshTimer);
            this._refreshTimer = null;
        }
        for (const h of this._hooks) {
            Hooks.off(h.event, h.id);
        }
        this._hooks = [];
    }
}

/**
 * Open (or focus) the GM Resource Log Viewer with optional user overrides.
 * @param {Partial<typeof DEFAULT_GM_VIEWER_CONFIG>} [userConfig={}]
 */
export function openGMLogViewer(userConfig = {}) {
    const existing = foundry.applications.instances.get(APP_ID);
    if (existing) {
        existing.bringToFront();
        return;
    }

    const config = foundry.utils.mergeObject(
        DEFAULT_GM_VIEWER_CONFIG,
        userConfig,
        { inplace: false }
    );

    new DhteieGmLogViewer(config).render({ force: true });
}