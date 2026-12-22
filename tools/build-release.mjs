import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";

const OUT_FILE = "dhteie.zip";
const INCLUDE = ["module.json", "scripts", "packs", "sounds", "icons", "README.md"];

if (fs.existsSync(OUT_FILE)) {
    fs.unlinkSync(OUT_FILE);
}

const zip = new AdmZip();

for (const entry of INCLUDE) {
    if (!fs.existsSync(entry)) {
        console.warn(`[release] Skipping missing path: ${entry}`);
        continue;
    }

    const stat = fs.statSync(entry);
    if (stat.isDirectory()) {
        zip.addLocalFolder(entry, entry);
    } else {
        zip.addLocalFile(entry, path.dirname(entry) === "." ? "" : path.dirname(entry));
    }
}

zip.writeZip(OUT_FILE);
console.log(`[release] Wrote ${OUT_FILE}`);