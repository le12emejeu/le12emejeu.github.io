import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { activityPattern } from "../agenda-core.mjs";

export function validateActivityMarkers(ics) {
    const unfolded = ics.replace(/\r?\n[ \t]/g, "");
    const lines = unfolded.split(/\r?\n/);
    let inEvent = false;
    let markers = [];
    for (const line of lines) {
        if (line === "BEGIN:VEVENT") {
            inEvent = true;
            markers = [];
        } else if (line === "END:VEVENT") {
            if (markers.length > 1) throw new Error("Un événement contient plusieurs marqueurs d'activité.");
            inEvent = false;
        } else if (inEvent && /^DESCRIPTION(?:;[^:]*)?:/.test(line)) {
            const description = line.slice(line.indexOf(":") + 1);
            markers.push(...description.matchAll(activityPattern));
            const remaining = description.replace(activityPattern, "");
            if (remaining.includes("[TAG:") || remaining.includes("[12J-ACTIVITE:")) {
                throw new Error("Marqueur d'activité invalide : utilisez [TAG:nom-en-minuscules].");
            }
        }
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const path = process.argv[2];
        if (!path) throw new Error("Indiquez le fichier ICS à vérifier.");
        validateActivityMarkers(await readFile(path, "utf8"));
        console.log("Marqueurs d'activité valides.");
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
