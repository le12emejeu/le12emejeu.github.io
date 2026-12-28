import {
    attendanceGroups, formatEventTitle, formatOccurrence, formatPlanningOccurrence, isUpcoming,
    occurrencesBetween, parseCalendar, upcomingOccurrences
} from "./agenda-core.mjs?v=20261228-5";
import { parsePresences } from "./presences.mjs?v=20261228-5";

const elements = Object.fromEntries([
    "agenda-status", "upcoming-event", "event-count", "event-title", "event-datetime", "event-note",
    "fullcalendar-agenda", "upcoming-events", "planning-view", "planning-list",
    "open-planning", "presence-status", "sheet-link", "calendar-instruction", "calendar-sheet-action"
].map((id) => [id, document.getElementById(id)]));

const SHEET_EXPORT = "https://docs.google.com/spreadsheets/d/1mBfiurj-t1JUF8lpnIUoWOXCvgRxcJZCRxQk9WnX4z8/export?format=csv";
const REFRESH_INTERVAL = 5 * 60 * 1000;
const RETRY_DELAY = 5000;
const state = {
    parsed: null, selected: null, planning: false, planningEvents: [],
    presences: null, notes: new Map(), presenceError: false, presenceLoading: true, presenceWarning: "",
    lastFetch: 0, pending: null, retryTimer: null, planningSignature: ""
};
let calendar = null;

function refreshPlanning() {
    if (!state.parsed) {
        state.planningEvents = [];
        return;
    }
    if (state.presenceError) {
        state.planningEvents = upcomingOccurrences(ICAL, state.parsed, 12).events;
        return;
    }
    if (!state.presences?.size) {
        state.planningEvents = [];
        return;
    }
    const dates = [...state.presences.keys()].sort();
    const start = new Date(new Date(`${dates[0]}T00:00:00Z`).getTime() - 172800000);
    const end = new Date(new Date(`${dates[dates.length - 1]}T00:00:00Z`).getTime() + 172800000);
    state.planningEvents = occurrencesBetween(ICAL, state.parsed, start, end)
        .filter((event) => state.presences.has(event.date) && isUpcoming(event));
}

function updateUpcoming() {
    if (!state.parsed) return;
    refreshPlanning();
    if (!state.selected || !isUpcoming(state.selected)) {
        state.selected = upcomingOccurrences(ICAL, state.parsed, 1).events[0] || null;
    }
}

async function loadPresences(force = false, retry = false) {
    if (state.pending) return state.pending;
    if (!force && Date.now() - state.lastFetch < REFRESH_INTERVAL) return;
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
    state.lastFetch = Date.now();
    state.presenceLoading = true;
    render();
    state.pending = (async () => {
        let retryable = true;
        try {
            const response = await fetch(SHEET_EXPORT, {
                cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(15000)
            });
            if (!response.ok) {
                retryable = response.status === 429 || response.status >= 500;
                throw new Error(`HTTP ${response.status}`);
            }
            const contentType = response.headers.get("content-type") || "";
            if (contentType.includes("text/html")) {
                retryable = false;
                throw new Error("Le document ne fournit pas de fichier CSV public.");
            }
            const text = await response.text();
            retryable = false;
            const result = parsePresences(text);
            state.presences = result.dates;
            state.notes = result.notes;
            state.presenceWarning = result.ignoredHeaders.length
                ? "Certaines dates du document sont hors des 10 prochains mois ou ne correspondent pas au jour indiqué."
                : "";
            state.presenceError = false;
        } catch (error) {
            console.error("Impossible de charger les présences Google Sheets :", error);
            state.presences = null;
            state.notes = new Map();
            state.presenceError = true;
            state.presenceWarning = "";
            if (retryable && !retry) {
                state.retryTimer = setTimeout(() => {
                    state.retryTimer = null;
                    loadPresences(true, true);
                }, RETRY_DELAY);
            }
        } finally {
            state.presenceLoading = false;
            state.pending = null;
            try {
                updateUpcoming();
            } catch (error) {
                console.error("Impossible de préparer le planning :", error);
                state.presenceError = true;
                state.presences = null;
                state.notes = new Map();
                state.planningEvents = [];
            }
            render();
        }
    })();
    return state.pending;
}

function updateCalendar() {
    if (!calendar) return;
    calendar.batchRendering(() => {
        for (const item of calendar.getEvents()) {
            const selected = item.extendedProps.occurrence.id === state.selected?.id;
            if (item.extendedProps.selected !== selected) item.setExtendedProp("selected", selected);
        }
    });
}

function documentMessage(element, prefix) {
    const link = elements["sheet-link"].cloneNode(true);
    link.removeAttribute("id");
    link.classList.remove("btn", "btn-agenda");
    link.textContent = "document de disponibilités";
    element.replaceChildren(document.createTextNode(prefix), link, document.createTextNode("."));
}

function renderGroups(element, groups, showCounts, showNames) {
    element.replaceChildren(...groups.map(({ label, names }) => {
        const group = document.createElement("span");
        group.className = "attendance-group";
        group.textContent = `${label}${showCounts ? ` (${names.length})` : ""}`
            + (showNames && names.length ? ` : ${names.join(", ")}` : "");
        return group;
    }));
}

function renderAttendance(element, event, includeNames) {
    if (state.presenceError) {
        documentMessage(element, "Participants indisponibles. Consultez le ");
        return;
    }
    if (state.presenceLoading && !state.presences) {
        element.textContent = "Participants : chargement…";
        return;
    }
    const entries = state.presences?.get(event.date);
    if (!entries) {
        documentMessage(element, "Cette date ne figure pas dans le ");
        return;
    }
    renderGroups(element, attendanceGroups(entries), true, includeNames);
}

function renderPlanning() {
    const list = elements["planning-list"];
    const signature = JSON.stringify([
        state.presenceError, state.presenceLoading && !state.presences && !state.presenceError,
        state.planningEvents.map((event) => [
            event.id, state.notes.get(event.date), [...(state.presences?.get(event.date)?.values() || [])]
        ])
    ]);
    if (signature === state.planningSignature) return;
    state.planningSignature = signature;
    list.replaceChildren();
    if (state.presenceLoading && !state.presences && !state.presenceError) {
        list.textContent = "Chargement des disponibilités…";
        return;
    }
    if (!state.planningEvents.length) {
        list.textContent = state.presenceError
            ? "Aucun événement à venir trouvé."
            : "Aucun événement à venir ne correspond aux dates du document.";
        return;
    }
    for (const event of state.planningEvents) {
        const card = document.createElement("article");
        card.className = "upcoming-events planning-event";
        const date = document.createElement("p");
        date.className = "planning-event-date";
        date.textContent = formatPlanningOccurrence(event);
        const title = document.createElement("h3");
        title.className = "planning-event-title";
        title.textContent = formatEventTitle(event.title);
        const count = document.createElement("p");
        count.className = "planning-event-count";
        renderAttendance(count, event, false);
        const entries = state.presences?.get(event.date);
        card.append(date, title);
        const note = state.notes.get(event.date);
        if (note) {
            const noteElement = document.createElement("p");
            noteElement.className = "event-note";
            const text = document.createElement("em");
            text.textContent = note;
            noteElement.append(text);
            card.append(noteElement);
        }
        card.append(count);
        if (entries?.size) {
            const details = document.createElement("details");
            const summary = document.createElement("summary");
            summary.textContent = "Voir les participants";
            const names = document.createElement("p");
            renderGroups(names, attendanceGroups(entries).filter((group) => group.names.length), false, true);
            details.append(summary, names);
            card.append(details);
        }
        list.append(card);
    }
}

function render() {
    const event = state.selected;
    elements["upcoming-event"].hidden = !event;
    updateCalendar();
    if (event) {
        elements["event-title"].textContent = formatEventTitle(event.title);
        elements["event-datetime"].textContent = formatOccurrence(event);
        const note = state.notes.get(event.date) || "";
        elements["event-note"].textContent = note;
        elements["event-note"].hidden = !note;
        renderAttendance(elements["event-count"], event, true);
    }
    if (state.presenceError) {
        documentMessage(elements["presence-status"], "Impossible de charger les disponibilités. Vous pouvez consulter le ");
    } else {
        elements["presence-status"].textContent = state.presenceWarning;
    }
    if (state.planning) renderPlanning();
}

function selectEvent(event) {
    state.selected = event;
    render();
}

function setPlanning(planning) {
    updateUpcoming();
    state.planning = planning;
    elements["planning-view"].hidden = !planning;
    elements["upcoming-events"].hidden = planning;
    elements["calendar-instruction"].hidden = planning;
    elements["calendar-sheet-action"].hidden = planning;
    elements["fullcalendar-agenda"].parentElement.classList.toggle("planning-view", planning);
    for (const [name, selected] of [["calendar", !planning], ["planning", planning]]) {
        const control = elements["fullcalendar-agenda"].querySelector(`.fc-${name}-button`);
        control.classList.toggle("fc-button-active", selected);
        control.setAttribute("aria-pressed", String(selected));
    }
    if (!planning) calendar.updateSize();
    render();
}

elements["open-planning"].addEventListener("click", () => setPlanning(true));
window.addEventListener("online", () => loadPresences(true));
document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        updateUpcoming();
        render();
        loadPresences(true);
    }
});

async function start() {
    if (typeof ICAL === "undefined" || typeof FullCalendar === "undefined") {
        throw new Error("Les composants de l'agenda n'ont pas pu être chargés.");
    }
    const response = await fetch("./agenda.ics", { cache: "no-store" });
    if (!response.ok) throw new Error(`Impossible de charger agenda.ics (HTTP ${response.status}).`);
    state.parsed = parseCalendar(ICAL, await response.text());
    updateUpcoming();
    elements["agenda-status"].textContent = state.selected ? "" : "Aucun événement à venir trouvé.";
    elements["fullcalendar-agenda"].textContent = "";
    calendar = new FullCalendar.Calendar(elements["fullcalendar-agenda"], {
        initialView: "dayGridMonth", locale: "fr", firstDay: 1, timeZone: "local", height: "auto",
        initialDate: state.selected?.date,
        displayEventTime: true, displayEventEnd: false, eventDisplay: "block",
        customButtons: {
            calendar: { text: "Calendrier", click: () => setPlanning(false) },
            planning: { text: "Planning", click: () => setPlanning(true) }
        },
        headerToolbar: { left: "prev,next today", center: "title", right: "calendar,planning" },
        eventTimeFormat: { hour: "2-digit", minute: "2-digit", meridiem: false },
        events(info, success, failure) {
            try {
                const events = occurrencesBetween(ICAL, state.parsed,
                    new Date(info.start.getTime() - 172800000), new Date(info.end.getTime() + 172800000));
                success(events.map((event) => ({
                    id: event.id, title: event.title, start: event.localStart, allDay: event.allDay,
                    extendedProps: { occurrence: event, selected: event.id === state.selected?.id }
                })));
            } catch (error) {
                failure(error);
                elements["agenda-status"].textContent = `Erreur de lecture de l'agenda : ${error.message}`;
            }
        },
        eventClick(info) {
            info.jsEvent.preventDefault();
            const event = info.event.extendedProps.occurrence;
            const upcoming = isUpcoming(event);
            elements["agenda-status"].classList.toggle("past-event", !upcoming);
            if (!upcoming) {
                elements["agenda-status"].textContent = "Les événements passés ne peuvent pas être sélectionnés.";
                return;
            }
            selectEvent(event);
            elements["agenda-status"].textContent = "";
            elements["upcoming-event"].scrollIntoView({ behavior: "smooth", block: "nearest" });
        },
        eventClassNames(info) {
            return info.event.extendedProps.selected ? ["fc-event-selected"] : [];
        },
        eventDidMount(info) {
            if (info.event.allDay) info.el.classList.add("fc-event-allday");
        }
    });
    calendar.render();
    setPlanning(false);
    elements["open-planning"].disabled = false;
    loadPresences(true);
    setInterval(() => {
        if (!document.hidden) {
            updateUpcoming();
            render();
            loadPresences();
        }
    }, 60000);
}

start().catch((error) => {
    console.error("Erreur de chargement de l'agenda :", error);
    elements["agenda-status"].textContent = `Erreur de chargement de l'agenda : ${error.message}`;
    elements["fullcalendar-agenda"].textContent = "Impossible d'afficher l'agenda.";
});
