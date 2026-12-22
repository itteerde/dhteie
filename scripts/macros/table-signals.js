import { MODULE_ID } from "../config.js";

const DEFAULT_TABLE_SIGNALS_CONFIG = {
    defaultSignal: "rules",
    alertSound: `modules/${MODULE_ID}/sounds/turn.ogg`,
};

const SIGNALS = {
    xcard: {
        title: "X-CARD — IMMEDIATE STOP",
        desc: "Please rewind, fade to black, or skip the current content immediately. No explanation needed.",
        bg: "#4a1010",
        border: "#e74c3c",
        icon: "fa-solid fa-hand",
    },
    yellow: {
        title: "YELLOW — TREAD CAREFULLY",
        desc: "Approaching a sensitive boundary. Please slow down, soften the framing, or check in before escalating.",
        bg: "#4a3508",
        border: "#f39c12",
        icon: "fa-solid fa-triangle-exclamation",
    },
    rules: {
        title: "PAUSE — RULES / CLARIFICATION",
        desc: "Quick pause requested to clarify a rule, spotlight timing, or scene detail.",
        bg: "#102a43",
        border: "#3498db",
        icon: "fa-solid fa-scale-balanced",
    },
    afk: {
        title: "PAUSE — QUICK AFK / BIO BREAK",
        desc: "Stepping away from the keyboard for a couple of minutes.",
        bg: "#133b3a",
        border: "#1abc9c",
        icon: "fa-solid fa-mug-hot",
    },
    pacing: {
        title: "PACING — RECAP / SPOTLIGHT CHECK",
        desc: "Requesting a quick recap of the scene or a chance to jump into the spotlight.",
        bg: "#3b2f10",
        border: "#d4ac0d",
        icon: "fa-solid fa-compass",
    },
};

function buildCardHtml(key, note) {
    const s = SIGNALS[key];
    if (!s) return "";
    const safeNote = foundry.utils.escapeHTML(note.trim()).replace(/\n/g, "<br>");
    return `
    <div style="background:${s.bg};color:#f8f9fa;border-left:5px solid ${s.border};border-radius:4px;padding:10px 12px;box-shadow:0 2px 6px rgba(0,0,0,0.4);">
      <div style="font-weight:bold;font-size:1.05em;color:${s.border};margin-bottom:4px;">
        <i class="${s.icon}"></i> ${s.title}
      </div>
      <div style="font-size:0.92em;line-height:1.4;opacity:0.95;">${s.desc}</div>
      ${safeNote ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,0.2);font-style:italic;font-size:0.9em;"><strong>Note:</strong> ${safeNote}</div>` : ""}
    </div>`;
}

/**
 * Open the private Table Signals dialog to whisper a safety/pacing card to the GM.
 * @param {Partial<typeof DEFAULT_TABLE_SIGNALS_CONFIG>} [userConfig={}]
 */
export async function openTableSignals(userConfig = {}) {
    const config = foundry.utils.mergeObject(
        DEFAULT_TABLE_SIGNALS_CONFIG,
        userConfig,
        { inplace: false }
    );

    let selectedKey = SIGNALS[config.defaultSignal] ? config.defaultSignal : "rules";
    const safeUserName = foundry.utils.escapeHTML(game.user?.name ?? "Player");

    const content = `
    <div style="display:flex;flex-direction:column;gap:10px;min-width:440px;">
      <div style="font-size:0.9em;opacity:0.85;">
        <i class="fa-solid fa-eye-slash"></i> <strong>Whispered privately to the GM only</strong> as <strong>${safeUserName}</strong>:
      </div>

      <div id="sig-btns" style="display:grid;grid-template-columns:repeat(5,1fr);gap:5px;">
        <button type="button" data-sig="xcard" style="padding:6px 4px;cursor:pointer;"><i class="fa-solid fa-hand" style="color:#e74c3c;"></i><br>X-Card</button>
        <button type="button" data-sig="yellow" style="padding:6px 4px;cursor:pointer;"><i class="fa-solid fa-triangle-exclamation" style="color:#f39c12;"></i><br>Yellow</button>
        <button type="button" data-sig="rules" style="padding:6px 4px;cursor:pointer;"><i class="fa-solid fa-scale-balanced" style="color:#3498db;"></i><br>Rules</button>
        <button type="button" data-sig="afk" style="padding:6px 4px;cursor:pointer;"><i class="fa-solid fa-mug-hot" style="color:#1abc9c;"></i><br>AFK</button>
        <button type="button" data-sig="pacing" style="padding:6px 4px;cursor:pointer;"><i class="fa-solid fa-compass" style="color:#d4ac0d;"></i><br>Spotlight</button>
      </div>

      <div style="display:flex;flex-direction:column;gap:4px;">
        <label for="sig-note"><strong>Optional Details / Context:</strong></label>
        <textarea id="sig-note" rows="4" placeholder="Add details here (e.g., 'Back in 3 mins', 'Skip the spider scene', or 'Checking range rules')..." style="width:100%;resize:vertical;"></textarea>
      </div>

      <label style="display:flex;align-items:center;gap:6px;font-size:0.92em;cursor:pointer;">
        <input id="sig-sound" type="checkbox" checked />
        <span><i class="fa-solid fa-volume-high"></i> Play alert sound for GM</span>
      </label>

      <div style="display:flex;flex-direction:column;gap:4px;">
        <label><strong>Chat Preview:</strong></label>
        <div id="sig-preview" style="min-height:76px;border:1px dashed rgba(255,255,255,0.25);border-radius:4px;padding:6px;display:flex;align-items:center;justify-content:center;">
          <span style="opacity:0.55;font-style:italic;font-size:0.9em;">Select a signal above to generate a preview...</span>
        </div>
      </div>
    </div>`;

    await foundry.applications.api.DialogV2.wait({
        window: { title: "Whisper Table Signal to GM", icon: "fa-solid fa-hand" },
        content,
        render: (_ev, dlg) => {
            const el = dlg.element;
            const noteEl = el.querySelector("#sig-note");
            const soundEl = el.querySelector("#sig-sound");
            const previewEl = el.querySelector("#sig-preview");
            const btns = el.querySelectorAll("#sig-btns button");

            const refreshPreview = () => {
                if (!selectedKey) return;
                previewEl.style.display = "block";
                previewEl.style.border = "none";
                previewEl.style.padding = "0";
                previewEl.innerHTML = buildCardHtml(selectedKey, noteEl.value);
            };

            const selectSignal = (key) => {
                selectedKey = key;
                btns.forEach((b) => {
                    b.style.outline =
                        b.dataset.sig === key ? `2px solid ${SIGNALS[key].border}` : "none";
                });
                soundEl.checked = key !== "afk";
                refreshPreview();
            };

            btns.forEach((btn) => {
                btn.addEventListener("click", () => selectSignal(btn.dataset.sig));
            });

            noteEl.addEventListener("input", refreshPreview);

            if (selectedKey) selectSignal(selectedKey);
        },
        buttons: [
            {
                action: "send",
                label: "Whisper Signal to GM",
                icon: "fa-solid fa-paper-plane",
                default: true,
                callback: async (_ev, _btn, dlg) => {
                    if (!selectedKey) {
                        ui.notifications.warn("Please select a signal type before sending.");
                        return;
                    }

                    const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
                    if (!gmIds.length) {
                        ui.notifications.warn(
                            "No GM is currently online to receive the whisper. Signal was not sent."
                        );
                        return;
                    }

                    const el = dlg.element;
                    const note = el.querySelector("#sig-note").value;
                    const playSound = el.querySelector("#sig-sound").checked;

                    const msgData = {
                        speaker: { alias: game.user.name },
                        content: buildCardHtml(selectedKey, note),
                        whisper: gmIds,
                    };

                    if (playSound && config.alertSound) {
                        msgData.sound = config.alertSound;
                    }

                    await ChatMessage.create(msgData);
                    ui.notifications.info("Private signal whispered to the GM.");
                },
            },
        ],
        rejectClose: false,
    });
}