import { parisDate } from "./agenda-core.mjs?v=20261228-5";

const weekdays = new Map([
    ["dim", 0], ["lun", 1], ["mar", 2], ["mer", 3],
    ["jeu", 4], ["ven", 5], ["sam", 6]
]);
const statuses = new Map([["oui", "going"], ["peut-etre", "maybe"], ["non", "absent"]]);

function normalized(value) {
    return value.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    let closed = false;
    const input = text.replace(/^\uFEFF/, "");
    for (let i = 0; i < input.length; i++) {
        const char = input[i];
        if (quoted) {
            if (char === '"' && input[i + 1] === '"') {
                field += '"';
                i++;
            } else if (char === '"') {
                quoted = false;
                closed = true;
            } else {
                field += char;
            }
        } else if (char === '"') {
            if (field || closed) throw new Error("Guillemets CSV invalides.");
            quoted = true;
        } else if (char === "," || char === "\n" || char === "\r") {
            row.push(field);
            field = "";
            closed = false;
            if (char !== ",") {
                rows.push(row);
                row = [];
                if (char === "\r" && input[i + 1] === "\n") i++;
            }
        } else {
            if (closed) throw new Error("Caractères inattendus après un champ CSV.");
            field += char;
        }
    }
    if (quoted) throw new Error("Champ CSV non terminé.");
    if (field || row.length || closed) rows.push([...row, field]);
    return rows;
}

function windowDates(now) {
    const today = parisDate(now);
    const [year, month, day] = today.split("-").map(Number);
    const end = new Date(Date.UTC(year, month - 1 + 10, 1));
    const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
    end.setUTCDate(Math.min(day, lastDay));
    return { today, end: end.toISOString().slice(0, 10), year };
}

function headerDate(value, window) {
    const match = normalized(value).match(/^(dim|lun|mar|mer|jeu|ven|sam)\.?\s+(\d{1,2})\/(\d{1,2})$/);
    if (!match) throw new Error(`En-tête de date invalide : ${value}`);
    const [, weekday, day, month] = match;
    const validity = new Date(Date.UTC(2000, Number(month) - 1, Number(day)));
    if (validity.getUTCMonth() !== Number(month) - 1 || validity.getUTCDate() !== Number(day)) {
        throw new Error(`Date invalide : ${value}`);
    }
    const candidates = [];
    for (const year of [window.year, window.year + 1]) {
        const date = new Date(Date.UTC(year, Number(month) - 1, Number(day)));
        if (date.getUTCFullYear() !== year || date.getUTCMonth() !== Number(month) - 1
            || date.getUTCDate() !== Number(day) || date.getUTCDay() !== weekdays.get(weekday)) continue;
        const iso = date.toISOString().slice(0, 10);
        if (iso >= window.today && iso <= window.end) candidates.push(iso);
    }
    if (candidates.length > 1) throw new Error(`Date ambiguë : ${value}`);
    return candidates[0] || null;
}

export function parsePresences(text, now = new Date()) {
    const rows = parseCsv(text);
    const header = rows[0] || [];
    if (normalized(header[0] || "") !== "prenom") {
        throw new Error("Structure du tableur inattendue : la première colonne doit contenir Prénom.");
    }
    const firstDateColumn = normalized(header[1] || "") === "jeux apportes / note" ? 2 : 1;
    const window = windowDates(now);
    const columns = [];
    const dates = new Map();
    const notes = new Map();
    const ignoredHeaders = [];
    const columnCount = rows.reduce((max, row) => Math.max(max, row.length), header.length);
    const noteRows = rows.slice(1).reduce((indexes, row, index) => {
        if (/^note(?:\s*,\s*remarque)?$/.test(normalized(row[0] || ""))) indexes.push(index + 1);
        return indexes;
    }, []);
    if (noteRows.length > 1) throw new Error("Plusieurs lignes de remarques ont été trouvées.");
    const noteRow = noteRows[0];
    for (let column = firstDateColumn; column < columnCount; column++) {
        const value = (header[column] || "").trim();
        if (!value) {
            if (rows.slice(1).some((row) => (row[column] || "").trim())) {
                throw new Error("Une colonne de réponses ne possède pas de date.");
            }
            continue;
        }
        const date = headerDate(value, window);
        if (!date) {
            ignoredHeaders.push(value);
            continue;
        }
        if (dates.has(date)) throw new Error(`Date présente plusieurs fois : ${value}`);
        columns.push({ column, date });
        dates.set(date, new Map());
        const note = (rows[noteRow]?.[column] || "").trim();
        if (note) notes.set(date, note);
    }
    for (let index = 1; index < rows.length; index++) {
        if (index === noteRow) continue;
        const row = rows[index];
        const name = (row[0] || "").trim();
        for (const { column, date } of columns) {
            const value = (row[column] || "").trim();
            if (!value) continue;
            if (!name) throw new Error(`Prénom manquant à la ligne ${index + 1}.`);
            const status = statuses.get(normalized(value).replace(/\s+/g, "-"));
            if (!status) throw new Error(`Réponse invalide à la ligne ${index + 1}.`);
            dates.get(date).set(index, { name, status });
        }
    }
    return { dates, notes, ignoredHeaders };
}
