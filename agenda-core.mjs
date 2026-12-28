const PARIS = "Europe/Paris";
const planningDate = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "UTC", weekday: "long", day: "numeric", month: "long"
});
export const activityPattern = /\[(?:TAG|12J-ACTIVITE):([a-z0-9][a-z0-9-]{0,39})\]/g;

export function withoutActivityMarker(description) {
    return (description || "").replace(activityPattern, "").trim();
}

export function attendanceGroups(entries) {
    return [["going", "Participe"], ["maybe", "Peut-être"], ["absent", "Absents"]]
        .map(([status, label]) => ({
            label, names: [...entries.values()].filter((entry) => entry.status === status)
                .map((entry) => entry.name).sort((a, b) => a.localeCompare(b, "fr"))
        }));
}

function documentId(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function parisParts(date) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: PARIS, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(date);
    return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

export function parisDate(date) {
    const p = parisParts(date);
    return `${p.year}-${p.month}-${p.day}`;
}

function dateTime(ICAL, value) {
    const time = value.clone();
    if (!time.isDate && time.zone.tzid === "floating") {
        const zone = ICAL.TimezoneService.get(PARIS);
        if (!zone) throw new Error("Le fuseau Europe/Paris manque dans l'agenda.");
        time.zone = zone;
    }
    return time.toJSDate();
}

function createOccurrence(ICAL, event, originalStart, actualStart, source, inherited) {
    if (!actualStart) throw new Error(`Date manquante pour ${event.uid}.`);
    const allDay = actualStart.isDate;
    const date = allDay ? actualStart.toString() : parisDate(dateTime(ICAL, actualStart));
    const actualDate = allDay ? new Date(`${date}T00:00:00Z`) : dateTime(ICAL, actualStart);
    const parts = parisParts(actualDate);
    const localStart = allDay ? date : `${date}T${parts.hour}:${parts.minute}:${parts.second}`;
    const description = source.description || inherited.description || "";
    return {
        id: documentId(`${event.uid}|${originalStart ? originalStart.toString() : "single"}`),
        title: source.summary || inherited.summary || "Événement",
        description: withoutActivityMarker(description),
        location: source.location || inherited.location || "",
        allDay, date, actualDate, localStart
    };
}

export function parseCalendar(ICAL, text) {
    const calendar = new ICAL.Component(ICAL.parse(text));
    for (const component of calendar.getAllSubcomponents("vtimezone")) {
        const tzid = component.getFirstPropertyValue("tzid");
        if (tzid) ICAL.TimezoneService.register(tzid, new ICAL.Timezone({ component, tzid }));
    }
    const events = calendar.getAllSubcomponents("vevent").map((component) => new ICAL.Event(component));
    const masters = new Map();
    const exceptions = new Map();
    for (const event of events) {
        if (!event.uid) throw new Error("Un événement de l'agenda ne possède pas d'identifiant UID.");
        const recurrenceId = event.component.getFirstPropertyValue("recurrence-id");
        if (recurrenceId) {
            exceptions.set(`${event.uid}|${recurrenceId.toString()}`, { event, recurrenceId });
        } else {
            masters.set(event.uid, event);
        }
    }
    return { events, masters, exceptions };
}

export function occurrencesBetween(ICAL, parsed, start, end) {
    const result = [];
    const add = (occurrence) => {
        const eventTime = occurrence.actualDate.getTime();
        if (eventTime >= start.getTime() && eventTime < end.getTime()) result.push(occurrence);
    };
    for (const event of parsed.masters.values()) {
        if (event.component.getFirstPropertyValue("status") === "CANCELLED" || !event.startDate) continue;
        if (!event.isRecurring()) {
            add(createOccurrence(ICAL, event, null, event.startDate, event, event));
            continue;
        }
        const iterator = event.iterator();
        let next;
        let count = 0;
        while ((next = iterator.next())) {
            if (++count > 100000) throw new Error("La série contient trop d'occurrences pour être affichée.");
            const nextDate = next.isDate ? new Date(`${next.toString()}T00:00:00Z`) : dateTime(ICAL, next);
            if (nextDate >= end) break;
            if (parsed.exceptions.has(`${event.uid}|${next.toString()}`)) continue;
            if (nextDate >= start) add(createOccurrence(ICAL, event, next, next, event, event));
        }
    }
    for (const { event, recurrenceId } of parsed.exceptions.values()) {
        if (event.component.getFirstPropertyValue("status") === "CANCELLED") continue;
        const master = parsed.masters.get(event.uid) || event;
        add(createOccurrence(ICAL, master, recurrenceId, event.startDate, event, master));
    }
    return result.sort((a, b) => a.actualDate - b.actualDate || a.title.localeCompare(b.title, "fr"));
}

export function isUpcoming(event, now = new Date()) {
    return event.allDay ? event.date >= parisDate(now) : event.actualDate >= now;
}

export function upcomingOccurrences(ICAL, parsed, limit, now = new Date()) {
    const result = [];
    for (const { event, recurrenceId } of parsed.exceptions.values()) {
        if (event.component.getFirstPropertyValue("status") === "CANCELLED") continue;
        const master = parsed.masters.get(event.uid) || event;
        const occurrence = createOccurrence(ICAL, master, recurrenceId, event.startDate, event, master);
        if (isUpcoming(occurrence, now)) result.push(occurrence);
    }
    for (const event of parsed.masters.values()) {
        if (event.component.getFirstPropertyValue("status") === "CANCELLED" || !event.startDate) continue;
        if (!event.isRecurring()) {
            const occurrence = createOccurrence(ICAL, event, null, event.startDate, event, event);
            if (isUpcoming(occurrence, now)) result.push(occurrence);
            continue;
        }
        const iterator = event.iterator();
        let next;
        let examined = 0;
        let found = 0;
        while (found <= limit && (next = iterator.next())) {
            if (++examined > 100000) throw new Error("La série contient trop d'occurrences pour être affichée.");
            if (parsed.exceptions.has(`${event.uid}|${next.toString()}`)) continue;
            const occurrence = createOccurrence(ICAL, event, next, next, event, event);
            if (isUpcoming(occurrence, now)) {
                result.push(occurrence);
                found++;
            }
        }
    }
    result.sort((a, b) => a.actualDate - b.actualDate || a.title.localeCompare(b.title, "fr"));
    return { events: result.slice(0, limit), hasMore: result.length > limit };
}

export function formatOccurrence(event) {
    const date = new Date(`${event.date}T12:00:00Z`);
    const day = new Intl.DateTimeFormat("fr-FR", {
        timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric"
    }).format(date);
    if (event.allDay) return `${day} (journée entière)`;
    const time = new Intl.DateTimeFormat("fr-FR", {
        timeZone: PARIS, hour: "2-digit", minute: "2-digit"
    }).format(event.actualDate);
    return `${day} à ${time}`;
}

export function formatPlanningOccurrence(event) {
    const day = planningDate.format(new Date(`${event.date}T12:00:00Z`));
    if (event.allDay) return `${day} (journée entière)`;
    const { hour, minute } = parisParts(event.actualDate);
    return `${day} à ${hour}h${minute}`;
}

export function formatEventTitle(title) {
    return title.replace(/\s+à\s+partir\s+de\b.*$/iu, "").trim() || title;
}
