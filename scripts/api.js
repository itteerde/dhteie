import { MODULE_ID } from "./config.js";
import { getDiagnostics, setDebug } from "./guard.js";
import { openGMLogViewer } from "./macros/gm-log-viewer.js";
import { openTableSignals } from "./macros/table-signals.js";
import {
    startSpy,
    stopSpy,
    toggleSpy,
    resetSpyClock,
    isSpyActive,
    getSpyLog,
    clearSpyLog,
    copySpyLog,
} from "./features/hook-spy.js";

/**
 * Attach the public macro/module API to game.modules.get(MODULE_ID).api.
 */
export function publishAPI() {
    const mod = game.modules.get(MODULE_ID);
    if (!mod) {
        console.warn(`${MODULE_ID} not found`);
        return;
    }

    mod.api = {
        getDiagnostics,
        setDebug,
        openGMLogViewer,
        openTableSignals,
        startSpy,
        stopSpy,
        toggleSpy,
        resetSpyClock,
        isSpyActive,
        getSpyLog,
        clearSpyLog,
        copySpyLog,
    };
}