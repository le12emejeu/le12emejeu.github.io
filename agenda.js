import {
    activeSubscription, attendanceForEvent, attendanceGroups, formatEventTitle, formatOccurrence, formatPlanningOccurrence, isUpcoming,
    occurrencesBetween, parisDate, parseCalendar, responseForEvent, upcomingOccurrences
} from "./agenda-core.mjs";

const elements = Object.fromEntries([
    "agenda-status", "upcoming-event", "event-count", "event-title", "event-datetime", "event-participants",
    "participant-name", "participant-name-entry", "participant-name-display", "participation-actions",
    "participation-message", "fullcalendar-agenda", "nickname-dialog", "nickname-form", "nickname-input",
    "nickname-status", "nickname-cancel", "nickname-save", "recurrence-dialog", "recurrence-once",
    "recurrence-all", "recurrence-cancel", "upcoming-events", "participant-controls",
    "planning-view", "planning-profile", "planning-list"
].map((id) => [id, document.getElementById(id)]));

const CACHE_TIME = 2 * 60 * 60 * 1000;
const PLANNING_LIMIT = 16;
const days = { 0: "dimanche", 2: "mardi", 5: "vendredi" };
const emptyProfile = () => ({ name: "", responses: {}, subscriptions: {} });
const state = {
    parsed: null, selected: null, firebase: null, firebaseError: "", user: null, profile: emptyProfile(),
    profileReady: false, profileError: "", profileTimestamp: 0, profilePending: null, profileRevision: 0,
    cache: new Map(), busy: false, message: "", savedName: "", nicknameMessage: "",
    planning: false, planningEvents: [], planningSelectionChanged: false, recurrenceEvent: null
};
const planningCards = new Map();
let calendar = null;

try {
    state.savedName = localStorage.getItem("le12jeu-pseudo") || "";
    elements["participant-name"].value = state.savedName;
} catch (error) {
    console.warn("Le pseudo ne pourra pas être mémorisé sur cet appareil.", error);
    state.message = "Le pseudo ne pourra pas être mémorisé sur cet appareil.";
}

function cacheKey(kind, key) {
    return `${kind}:${key}`;
}

function cacheEntry(kind, key) {
    const id = cacheKey(kind, key);
    if (!state.cache.has(id)) state.cache.set(id, { entries: null, timestamp: 0, error: false, pending: null, patches: [] });
    return state.cache.get(id);
}

function applyPatch(entries, patch) {
    const result = entries.filter((entry) => entry.id !== patch.id);
    if (patch.value) result.push({ id: patch.id, ...patch.value });
    return result;
}

function updateCache(kind, key, uid, value) {
    const cache = cacheEntry(kind, key);
    const patch = { id: uid, value };
    if (cache.entries) cache.entries = applyPatch(cache.entries, patch);
    if (cache.pending || !cache.entries) cache.patches.push(patch);
}

async function loadCollection(kind, key) {
    const cache = cacheEntry(kind, key);
    if (cache.pending) return cache.pending;
    if (cache.timestamp && Date.now() - cache.timestamp < CACHE_TIME) return;
    cache.timestamp = Date.now();
    cache.error = false;
    cache.pending = state.firebase.readParticipants(kind, key).then((entries) => {
        cache.entries = cache.patches.reduce(applyPatch, entries);
        cache.patches = [];
    }).catch((error) => {
        console.error("Erreur de lecture des participations :", error);
        cache.error = true;
    }).finally(() => {
        cache.pending = null;
        render();
    });
    return cache.pending;
}

function loadVisible() {
    if (!state.firebase || !navigator.onLine || document.hidden) return;
    const events = state.planning ? state.planningEvents : [state.selected].filter(Boolean);
    for (const event of events) {
        loadCollection("event", event.id);
        if (event.recurringKey) loadCollection("activity", event.recurringKey);
    }
}

function attendance(event) {
    const registrations = cacheEntry("event", event.id);
    const subscriptions = event.recurringKey ? cacheEntry("activity", event.recurringKey) : null;
    return {
        loading: !registrations.entries || (subscriptions && !subscriptions.entries),
        error: registrations.error || subscriptions?.error,
        entries: attendanceForEvent(event, registrations.entries || [], subscriptions?.entries || [])
    };
}

function currentResponse(event) {
    if (!state.profileReady) return "unknown";
    return responseForEvent(event, state.profile.responses, state.profile.subscriptions) || "unanswered";
}

function updateCalendar() {
    if (!calendar) return;
    calendar.batchRendering(() => {
        for (const item of calendar.getEvents()) {
            const occurrence = item.extendedProps.occurrence;
            const selected = occurrence.id === state.selected?.id;
            const response = currentResponse(occurrence);
            if (item.extendedProps.selected !== selected) item.setExtendedProp("selected", selected);
            if (item.extendedProps.response !== response) item.setExtendedProp("response", response);
        }
    });
}

function button(label, disabled, action, pressed) {
    const item = document.createElement("button");
    item.className = "action";
    item.type = "button";
    item.textContent = label;
    item.disabled = disabled;
    if (pressed !== undefined) item.setAttribute("aria-pressed", String(pressed));
    item.addEventListener("click", action);
    return item;
}

function getName() {
    const name = (state.savedName || state.profile.name || elements["participant-name"].value).trim();
    if (!name || name.length > 20 || /[\r\n]/.test(name)) {
        elements["participant-name"].focus();
        throw new Error("Indiquez un prénom ou pseudo de 1 à 20 caractères.");
    }
    return name;
}

function saveLocalName(name) {
    state.savedName = name;
    try {
        localStorage.setItem("le12jeu-pseudo", name);
        return true;
    } catch (error) {
        console.warn("Impossible de mémoriser le pseudo.", error);
        return false;
    }
}

async function ensureUser() {
    if (state.user) return state.user;
    const user = await state.firebase.identity();
    const profile = await state.firebase.readProfile(user);
    state.user = user;
    state.profile = profile;
    return user;
}

async function refreshProfile() {
    if (!state.firebase || state.busy || !navigator.onLine || document.hidden || state.profilePending
        || (state.profileTimestamp && Date.now() - state.profileTimestamp < CACHE_TIME)) return;
    const previousTimestamp = state.profileTimestamp;
    state.profileTimestamp = Date.now();
    const revision = state.profileRevision;
    state.profilePending = (async () => {
        const user = await state.firebase.currentIdentity();
        if (document.hidden) {
            state.profileTimestamp = previousTimestamp;
            return;
        }
        const profile = user ? await state.firebase.readProfile(user) : emptyProfile();
        if (revision !== state.profileRevision) return;
        state.user = user;
        state.profile = profile;
        state.profileReady = true;
        state.profileError = "";
    })().catch((error) => {
        console.error("Erreur de lecture du profil :", error);
        state.profileError = "Impossible de synchroniser vos réponses. Rechargez la page pour réessayer.";
    }).finally(() => {
        state.profilePending = null;
        render();
    });
    await state.profilePending;
}

async function perform(action, needsName = false) {
    if (state.busy) return;
    state.busy = true;
    state.profileRevision++;
    state.message = "Enregistrement en cours…";
    render();
    const timer = setTimeout(() => {
        state.message = "La connexion est lente : la modification n'est pas encore confirmée.";
        render();
    }, 15000);
    try {
        const name = needsName ? getName() : null;
        const user = await ensureUser();
        await action(user, name);
        state.message = name && !saveLocalName(name)
            ? "Modification enregistrée, mais le pseudo ne peut pas être mémorisé sur cet appareil."
            : "Modification enregistrée.";
    } catch (error) {
        console.error("Erreur d'inscription :", error);
        state.message = `Modification non confirmée : ${error.message || "vérifiez votre connexion et réessayez."}`;
    } finally {
        clearTimeout(timer);
        state.busy = false;
        render();
    }
}

function setResponse(event, status) {
    perform(async (user, name) => {
        const responses = state.profile.responses;
        const expiredIds = Object.keys(responses).length >= 450
            ? Object.entries(responses).filter(([, value]) => value.date < parisDate(new Date())).map(([id]) => id)
            : [];
        const response = await state.firebase.saveResponse(user, event, name, status, expiredIds);
        state.profile.name = name;
        for (const id of expiredIds) delete responses[id];
        state.profile.responses[event.id] = response;
        updateCache("event", event.id, user.uid, { name, status, subscriptionVersion: "" });
    }, true);
}

function clearResponse(event) {
    perform(async (user) => {
        await state.firebase.clearResponse(user, event);
        delete state.profile.responses[event.id];
        updateCache("event", event.id, user.uid, null);
    });
}

function subscribe(event) {
    perform(async (user, name) => {
        const subscription = await state.firebase.saveSubscription(user, event, name, parisDate(new Date()));
        state.profile.name = name;
        state.profile.subscriptions[event.recurringKey] = subscription;
        updateCache("activity", event.recurringKey, user.uid, subscription);
        delete state.profile.responses[event.id];
        updateCache("event", event.id, user.uid, null);
    }, true);
}

function stopSubscription(event) {
    perform(async (user) => {
        const subscription = await state.firebase.stopSubscription(user, event, state.profile.subscriptions[event.recurringKey]);
        state.profile.subscriptions[event.recurringKey] = subscription;
        updateCache("activity", event.recurringKey, user.uid, subscription);
    });
}

function renderAttendance(event) {
    const data = attendance(event);
    elements["event-participants"].textContent = "";
    if (data.error) {
        elements["event-count"].textContent = "Participants indisponibles.";
        return;
    }
    if (data.loading) {
        elements["event-count"].textContent = "Participants : chargement…";
        return;
    }
    const groups = attendanceGroups(data.entries).map(({ label, names }) =>
        `${label} (${names.length})${names.length ? ` : ${names.join(", ")}` : ""}`);
    elements["event-count"].textContent = data.entries.size ? groups.join(" · ") : "Aucun participant pour l'instant";
}

function renderActions(actions, event, disabled) {
    const response = currentResponse(event);
    const recurring = activeSubscription(state.profile.subscriptions[event.recurringKey], event.date);
    const signature = JSON.stringify([event.id, response, recurring, disabled]);
    if (actions.dataset.signature === signature) return;
    actions.dataset.signature = signature;
    actions.replaceChildren();
    const selectActionEvent = () => {
        state.selected = event;
        if (state.planning) state.planningSelectionChanged = true;
    };
    for (const [status, label] of [["going", "✓ Je viens"], ["maybe", "? Peut-être"], ["absent", "❌ Absent"]]) {
        actions.append(button(label, disabled, () => {
            selectActionEvent();
            if (status === response) {
                if (recurring) setResponse(event, "unanswered");
                else clearResponse(event);
            } else if (status === "going" && event.recurringKey && !recurring) {
                try {
                    getName();
                    state.recurrenceEvent = event;
                    elements["recurrence-all"].textContent = `Toutes les éditions du ${days[event.weekday]}`;
                    elements["recurrence-dialog"].showModal();
                } catch (error) {
                    state.message = error.message;
                    render();
                }
            } else {
                setResponse(event, status);
            }
        }, response === status));
    }
    if (recurring) {
        actions.append(button("Arrêter ma participation récurrente à partir de cette date", disabled, () => {
            selectActionEvent();
            stopSubscription(event);
        }));
    }
}

function createPlanningCard() {
    const card = document.createElement("article");
    card.className = "upcoming-events planning-event";
    const date = document.createElement("p");
    date.className = "planning-event-date";
    const title = document.createElement("h3");
    title.className = "planning-event-title";
    const count = document.createElement("p");
    count.className = "planning-event-count";
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Voir les participants";
    const names = document.createElement("p");
    details.append(summary, names);
    const actions = document.createElement("div");
    actions.className = "participation-actions";
    card.append(date, title, count, details, actions);
    return { card, date, title, count, details, names, actions };
}

function renderPlanning(disabled) {
    const visibleIds = new Set(state.planningEvents.map((event) => event.id));
    for (const [id, card] of planningCards) {
        if (!visibleIds.has(id)) {
            card.card.remove();
            planningCards.delete(id);
        }
    }
    for (const event of state.planningEvents) {
        if (!planningCards.has(event.id)) {
            const card = createPlanningCard();
            planningCards.set(event.id, card);
            elements["planning-list"].append(card.card);
        }
        const card = planningCards.get(event.id);
        card.date.textContent = formatPlanningOccurrence(event);
        card.title.textContent = formatEventTitle(event.title);
        const data = attendance(event);
        card.details.hidden = true;
        if (data.error || (data.loading && (state.firebaseError || !navigator.onLine))) {
            card.count.textContent = "Participants indisponibles.";
        } else if (data.loading) {
            card.count.textContent = "Participants : chargement…";
        } else {
            const groups = attendanceGroups(data.entries);
            card.count.textContent = groups.map(({ label, names }) => `${label} (${names.length})`).join(" · ");
            card.names.textContent = groups.filter(({ names }) => names.length)
                .map(({ label, names }) => `${label} : ${names.join(", ")}`).join(" · ");
            card.details.hidden = !data.entries.size;
        }
        renderActions(card.actions, event, disabled);
    }
    if (!state.planningEvents.length) {
        elements["planning-list"].textContent = "Aucun événement à venir trouvé.";
    }
}

function render() {
    const event = state.selected;
    elements["upcoming-event"].hidden = !event;
    updateCalendar();
    const disabled = state.busy || !state.profileReady || !state.firebase
        || Boolean(state.firebaseError || state.profileError) || !navigator.onLine;
    if (!event) {
        if (state.planning) renderPlanning(disabled);
        return;
    }
    elements["event-title"].textContent = formatEventTitle(event.title);
    elements["event-datetime"].textContent = formatOccurrence(event);
    renderAttendance(event);

    const displayName = state.savedName || state.profile.name;
    elements["participant-name-entry"].hidden = Boolean(displayName);
    elements["participant-name-display"].hidden = !displayName;
    elements["participant-name-display"].textContent = `Mon prénom ou pseudo : ${displayName} · modifier`;
    elements["nickname-save"].disabled = disabled;
    elements["nickname-status"].textContent = state.nicknameMessage || (disabled ? "Modification indisponible : vérifiez la connexion." : "");

    renderActions(elements["participation-actions"], event, disabled);
    if (state.planning) renderPlanning(disabled);
    elements["participation-message"].textContent = state.firebaseError || state.profileError || (state.busy ? state.message
        : !navigator.onLine ? "Hors ligne : les inscriptions sont indisponibles."
            : !state.profileReady ? "Chargement de vos réponses…"
                : state.message);
}

elements["recurrence-once"].addEventListener("click", () => {
    elements["recurrence-dialog"].close();
    setResponse(state.recurrenceEvent, "going");
});
elements["recurrence-all"].addEventListener("click", () => {
    elements["recurrence-dialog"].close();
    subscribe(state.recurrenceEvent);
});
elements["recurrence-cancel"].addEventListener("click", () => elements["recurrence-dialog"].close());

elements["participant-name-display"].addEventListener("click", () => {
    elements["nickname-input"].value = state.savedName || state.profile.name;
    state.nicknameMessage = "";
    elements["nickname-dialog"].showModal();
    elements["nickname-input"].focus();
});
elements["nickname-cancel"].addEventListener("click", () => elements["nickname-dialog"].close());
elements["nickname-dialog"].addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        event.preventDefault();
        elements["nickname-dialog"].close();
    }
});
elements["nickname-form"].addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = elements["nickname-input"].value.trim();
    if (!name || name.length > 20 || /[\r\n]/.test(name)) {
        elements["nickname-status"].textContent = "Indiquez un prénom ou pseudo de 1 à 20 caractères.";
        return;
    }
    if (elements["nickname-save"].disabled) return;
    state.busy = true;
    state.profileRevision++;
    state.nicknameMessage = "Enregistrement en cours…";
    render();
    try {
        const selected = state.selected;
        const subscription = state.profile.subscriptions[selected.recurringKey];
        if (state.user) {
            await state.firebase.renameParticipation(state.user, selected, name, Boolean(state.profile.responses[selected.id]), subscription);
            state.profile.name = name;
            if (state.profile.responses[selected.id]) {
                const current = cacheEntry("event", selected.id).entries?.find((entry) => entry.id === state.user.uid);
                if (current) updateCache("event", selected.id, state.user.uid, { ...current, name });
            }
            if (subscription) {
                state.profile.subscriptions[selected.recurringKey] = { ...subscription, name };
                updateCache("activity", selected.recurringKey, state.user.uid, { ...subscription, name });
            }
        }
        state.message = saveLocalName(name) ? "Prénom ou pseudo modifié."
            : "Pseudo modifié, mais il ne peut pas être mémorisé sur cet appareil.";
        elements["nickname-dialog"].close();
    } catch (error) {
        console.error("Erreur de modification du pseudo :", error);
        state.nicknameMessage = `Modification non confirmée : ${error.message || "vérifiez votre connexion et réessayez."}`;
    } finally {
        state.busy = false;
        render();
    }
});

function selectEvent(event) {
    state.selected = event;
    state.message = "";
    loadVisible();
    render();
}

function updateUpcoming() {
    let changed = false;
    if (state.planningEvents.length && !isUpcoming(state.planningEvents[0])) {
        state.planningEvents = upcomingOccurrences(ICAL, state.parsed, PLANNING_LIMIT).events;
        changed = true;
    }
    if (state.selected && !isUpcoming(state.selected)) {
        state.selected = state.planningEvents[0] || null;
        changed = true;
    }
    return changed;
}

function setPlanning(planning) {
    updateUpcoming();
    if (state.planning && !planning && state.planningSelectionChanged && state.selected) {
        calendar.gotoDate(state.selected.date);
    }
    if (!state.planning && planning) state.planningSelectionChanged = false;
    state.planning = planning;
    elements["planning-view"].hidden = !planning;
    elements["upcoming-events"].hidden = planning;
    elements["fullcalendar-agenda"].parentElement.classList.toggle("planning-view", planning);
    (planning ? elements["planning-profile"] : elements["upcoming-event"]).append(elements["participant-controls"]);
    for (const [name, selected] of [["calendar", !planning], ["planning", planning]]) {
        const control = elements["fullcalendar-agenda"].querySelector(`.fc-${name}-button`);
        control.classList.toggle("fc-button-active", selected);
        control.setAttribute("aria-pressed", String(selected));
    }
    if (!planning) calendar.updateSize();
    loadVisible();
    render();
}

window.addEventListener("online", () => { loadVisible(); refreshProfile(); render(); });
window.addEventListener("offline", render);
window.addEventListener("storage", (event) => {
    if (event.key === "le12jeu-pseudo") {
        state.savedName = event.newValue || "";
        render();
    }
});
document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        if (updateUpcoming()) render();
        loadVisible();
        refreshProfile();
    }
});

async function start() {
    if (typeof ICAL === "undefined" || typeof FullCalendar === "undefined") {
        throw new Error("Les composants de l'agenda n'ont pas pu être chargés.");
    }
    const response = await fetch("./agenda.ics", { cache: "no-store" });
    if (!response.ok) throw new Error(`Impossible de charger agenda.ics (HTTP ${response.status}).`);
    state.parsed = parseCalendar(ICAL, await response.text());
    state.planningEvents = upcomingOccurrences(ICAL, state.parsed, PLANNING_LIMIT).events;
    state.selected = state.planningEvents[0] || null;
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
                    extendedProps: { occurrence: event, selected: event.id === state.selected?.id, response: currentResponse(event) }
                })));
            } catch (error) {
                failure(error);
                elements["agenda-status"].textContent = `Erreur de lecture de l'agenda : ${error.message}`;
            }
        },
        eventClick(info) {
            info.jsEvent.preventDefault();
            const event = info.event.extendedProps.occurrence;
            if (!isUpcoming(event)) {
                elements["agenda-status"].textContent = "Les événements passés ne peuvent pas être sélectionnés.";
                return;
            }
            selectEvent(event);
            elements["agenda-status"].textContent = "";
            elements["upcoming-event"].scrollIntoView({ behavior: "smooth", block: "nearest" });
        },
        eventClassNames(info) {
            return [`fc-response-${info.event.extendedProps.response}`, ...(info.event.extendedProps.selected ? ["fc-event-selected"] : [])];
        },
        eventDidMount(info) {
            if (info.event.allDay) info.el.classList.add("fc-event-allday");
        }
    });
    calendar.render();
    setPlanning(false);
    render();
    setInterval(() => {
        if (updateUpcoming()) render();
        if (!document.hidden) {
            loadVisible();
            refreshProfile();
        }
    }, 60000);
    try {
        state.firebase = await import("./participations.mjs");
        await refreshProfile();
        loadVisible();
        render();
    } catch (error) {
        console.error("Firebase est indisponible :", error);
        state.firebaseError = "Le service de participation est indisponible. Rechargez la page.";
        render();
    }
}

start().catch((error) => {
    console.error("Erreur de chargement de l'agenda :", error);
    elements["agenda-status"].textContent = `Erreur de chargement de l'agenda : ${error.message}`;
    elements["fullcalendar-agenda"].textContent = "Impossible d'afficher l'agenda.";
});
