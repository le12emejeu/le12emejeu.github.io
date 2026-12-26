import {
    activeSubscription, attendanceForEvent, attendanceGroups, formatEventTitle, formatOccurrence, formatPlanningOccurrence, isUpcoming,
    occurrencesBetween, parisDate, parseCalendar, responseForEvent, upcomingOccurrences
} from "./agenda-core.mjs?v=20261226-1";
import { facebookCredential, facebookLogin, initializeFacebook, suggestedProfileName } from "./social-login.mjs?v=20261226-4";

const elements = Object.fromEntries([
    "agenda-status", "upcoming-event", "event-count", "event-title", "event-datetime", "event-participants",
    "participant-name", "participant-name-display", "participation-actions",
    "participation-message", "fullcalendar-agenda", "nickname-dialog", "nickname-form", "nickname-input",
    "nickname-status", "nickname-cancel", "nickname-save", "upcoming-events", "participant-controls",
    "planning-view", "planning-profile", "planning-list", "open-planning", "auth-status", "auth-dialog", "auth-dialog-title",
    "auth-dialog-message", "auth-providers", "auth-name-form", "auth-submit", "auth-cancel", "auth-google", "auth-facebook",
    "auth-message", "auth-conflict-dialog", "auth-conflict-title", "auth-conflict-switch", "auth-conflict-cancel"
].map((id) => [id, document.getElementById(id)]));

const CACHE_TIME = 2 * 60 * 60 * 1000;
const PLANNING_LIMIT = 16;
const FACEBOOK_LOGIN_ENABLED_BY_DEFAULT = false;
const emptyProfile = () => ({ name: "", responses: {}, subscriptions: {} });
const state = {
    parsed: null, selected: null, firebase: null, firebaseError: "", user: null, profile: emptyProfile(),
    profileReady: false, profileError: "", profileTimestamp: 0, profilePending: null, profileRevision: 0,
    cache: new Map(), busy: false, message: "", nicknameMessage: "",
    planning: false, planningEvents: [], planningSelectionChanged: false,
    authReady: false, authMessage: "", facebookStatus: "idle"
};
const planningCards = new Map();
let calendar = null;
let pendingProviderName = "";
let pendingResponse = null;
let socialAttempt = 0;
let socialAutoDisabled = false;
let facebookLoginEnabled = FACEBOOK_LOGIN_ENABLED_BY_DEFAULT;
let facebookPreparation = null;
let messageTimer = null;

try {
    socialAutoDisabled = localStorage.getItem("le12jeu-social-auto-disabled") === "1";
    facebookLoginEnabled ||= localStorage.getItem("facebook_active") === "true";
} catch (error) {
    console.warn("Impossible de lire le choix de connexion.", error);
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

function getName(value) {
    const name = value.trim();
    if (!name || name.length > 20 || /[\r\n]/.test(name)) {
        elements["participant-name"].focus();
        throw new Error("Indiquez un prénom ou pseudo de 1 à 20 caractères.");
    }
    return name;
}

function profileName() {
    return state.profile.name;
}

function isSocialUser(user) {
    return Boolean(user && !user.isAnonymous
        && user.providerData.some(({ providerId }) => providerId === "google.com" || providerId === "facebook.com"));
}

async function ensureUser() {
    const user = await state.firebase.currentIdentity();
    if (!isSocialUser(user) || user.uid !== state.user?.uid) {
        throw new Error("Connectez-vous avec Google ou Facebook pour répondre.");
    }
    return user;
}

function assertCurrentUser(user) {
    if (state.user?.uid !== user.uid) throw new Error("Le compte a changé pendant l'opération. Actualisez le site.");
}

function identityChanged(user) {
    const changed = !state.authReady || state.user?.uid !== user?.uid;
    if (changed) {
        state.profileRevision++;
        state.profile = emptyProfile();
        state.profileReady = false;
        state.profileError = "";
        state.profileTimestamp = 0;
        elements["participant-name"].value = "";
    }
    state.user = user;
    state.authReady = true;
    elements["auth-status"].dataset.state = "ready";
    render();
    if (changed) refreshProfile();
}

async function refreshProfile() {
    if (!state.firebase || !state.authReady || state.busy || !navigator.onLine || document.hidden || state.profilePending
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
        if (revision === state.profileRevision) {
            console.error("Erreur de lecture du profil :", error);
            state.profileError = "Impossible de synchroniser vos réponses. Rechargez la page pour réessayer.";
        }
    }).finally(() => {
        state.profilePending = null;
        render();
        if (revision !== state.profileRevision) refreshProfile();
    });
    await state.profilePending;
}

async function perform(action, name) {
    if (state.busy) return;
    clearTimeout(messageTimer);
    state.busy = true;
    state.profileRevision++;
    state.message = "Enregistrement en cours…";
    render();
    const timer = setTimeout(() => {
        state.message = "La connexion est lente : la modification n'est pas encore confirmée.";
        render();
    }, 15000);
    try {
        const user = await ensureUser();
        await action(user, name);
        state.message = "Modification enregistrée.";
        messageTimer = setTimeout(() => {
            if (state.message === "Modification enregistrée.") {
                state.message = "";
                render();
            }
        }, 4000);
    } catch (error) {
        console.error("Erreur d'inscription :", error);
        state.message = `Modification non confirmée : ${error.message || "vérifiez votre connexion et réessayez."}`;
    } finally {
        clearTimeout(timer);
        state.busy = false;
        render();
        refreshProfile();
    }
}

function setResponse(event, status, name) {
    perform(async (user, name) => {
        const responses = state.profile.responses;
        const expiredIds = Object.keys(responses).length >= 450
            ? Object.entries(responses).filter(([, value]) => value.date < parisDate(new Date())).map(([id]) => id)
            : [];
        const response = await state.firebase.saveResponse(user, event, name, status, expiredIds);
        assertCurrentUser(user);
        state.profile.name = name;
        for (const id of expiredIds) delete responses[id];
        state.profile.responses[event.id] = response;
        updateCache("event", event.id, user.uid, { name, status, subscriptionVersion: "" });
    }, name);
}

function clearResponse(event, name) {
    perform(async (user) => {
        await state.firebase.clearResponse(user, event, name);
        assertCurrentUser(user);
        state.profile.name = name;
        delete state.profile.responses[event.id];
        updateCache("event", event.id, user.uid, null);
    }, name);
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
    actions.classList.toggle("has-response", ["going", "maybe", "absent"].includes(response));
    actions.replaceChildren();
    const selectActionEvent = () => {
        state.selected = event;
        if (state.planning) state.planningSelectionChanged = true;
    };
    for (const [status, label] of [["going", "✓ Je viens"], ["maybe", "? Peut-être"], ["absent", "❌ Absent"]]) {
        actions.append(button(label, disabled, () => {
            selectActionEvent();
            const uid = state.user?.uid || null;
            pendingResponse = { event, status, uid, expectedUid: uid, previousResponse: response, recurring };
            if (isSocialUser(state.user) && state.profile.name) {
                applyPendingResponse(state.profile.name);
            } else {
                showAuthDialog();
            }
        }, response === status));
    }
}

function showAuthDialog() {
    const connected = isSocialUser(state.user);
    elements["participant-name"].value = state.profile.name || (connected ? suggestedProfileName(state.user) : "");
    state.authMessage = "";
    render();
    elements["auth-dialog"].showModal();
    elements[connected ? "participant-name" : "auth-google"].focus();
    if (!connected && facebookLoginEnabled) {
        prepareFacebookLogin();
        if (!state.user?.isAnonymous && !socialAutoDisabled) trySocialLogin();
    }
}

function applyPendingResponse(name) {
    if (!pendingResponse) return;
    cancelSocialLogin();
    const { event, status, uid, previousResponse, recurring } = pendingResponse;
    pendingResponse = null;
    if (elements["auth-dialog"].open) elements["auth-dialog"].close();
    if (uid === (state.user?.uid || null) && previousResponse === status) {
        if (recurring) setResponse(event, "unanswered", name);
        else clearResponse(event, name);
    } else {
        setResponse(event, status, name);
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
    const disabled = state.busy || !state.authReady || !state.profileReady || !state.firebase
        || Boolean(state.firebaseError || state.profileError) || !navigator.onLine;
    if (!event) {
        if (state.planning) renderPlanning(disabled);
        return;
    }
    elements["event-title"].textContent = formatEventTitle(event.title);
    elements["event-datetime"].textContent = formatOccurrence(event);
    renderAttendance(event);

    const displayName = profileName();
    const connected = isSocialUser(state.user);
    elements["participant-name-display"].hidden = !displayName || !connected;
    elements["participant-name-display"].textContent = `Mon prénom ou pseudo : ${displayName} · modifier`;
    elements["auth-status"].textContent = state.firebaseError || (!state.authReady
        ? (elements["auth-status"].dataset.state === "timeout"
            ? "Connexion indisponible ou trop lente. Rechargez la page et vérifiez votre connexion."
            : "Chargement de la connexion…")
        : "");
    elements["auth-status"].hidden = Boolean(state.authReady && !state.firebaseError);
    elements["auth-providers"].hidden = connected;
    elements["auth-name-form"].hidden = !connected;
    elements["auth-dialog-title"].textContent = connected ? "Indiquez votre prénom ou pseudo" : "Choisissez comment répondre";
    elements["auth-submit"].disabled = state.busy || !connected || !state.authReady || !state.profileReady || !navigator.onLine;
    elements["auth-cancel"].disabled = state.busy;
    elements["participant-name"].disabled = state.busy;
    for (const id of ["auth-google", "auth-facebook"]) {
        elements[id].disabled = state.busy || !state.authReady || !state.firebase || !navigator.onLine;
    }
    elements["auth-facebook"].hidden = !facebookLoginEnabled;
    elements["auth-facebook"].disabled ||= !facebookLoginEnabled || state.facebookStatus === "loading";
    elements["auth-facebook"].textContent = state.facebookStatus === "loading"
        ? "Chargement de Facebook…" : "Se connecter avec Facebook";
    elements["auth-dialog-message"].textContent = state.authMessage;
    elements["auth-message"].textContent = elements["auth-dialog"].open ? "" : state.authMessage;
    elements["nickname-save"].disabled = disabled;
    elements["nickname-status"].textContent = state.nicknameMessage || (disabled ? "Modification indisponible : vérifiez la connexion." : "");

    renderActions(elements["participation-actions"], event, disabled);
    if (state.planning) renderPlanning(disabled);
    elements["participation-message"].textContent = state.firebaseError || state.profileError || (state.busy ? state.message
        : !navigator.onLine ? "Hors ligne : les inscriptions sont indisponibles."
            : !state.profileReady ? "Chargement de vos réponses…"
                : state.message);
}

function cancelPendingResponse() {
    if (state.busy) return;
    cancelSocialLogin();
    pendingResponse = null;
    state.authMessage = "";
    elements["auth-dialog"].close();
    render();
}

elements["auth-cancel"].addEventListener("click", cancelPendingResponse);
elements["auth-dialog"].addEventListener("cancel", (event) => {
    event.preventDefault();
    cancelPendingResponse();
});
elements["auth-name-form"].addEventListener("submit", (event) => {
    event.preventDefault();
    try {
        if (!isSocialUser(state.user)) {
            throw new Error("Connectez-vous avec Google ou Facebook pour répondre.");
        }
        if (pendingResponse && pendingResponse.expectedUid !== (state.user?.uid || null)) {
            throw new Error("Le compte a changé. Annulez puis choisissez à nouveau votre réponse.");
        }
        applyPendingResponse(getName(elements["participant-name"].value));
    } catch (error) {
        state.authMessage = error.message;
        render();
    }
});

elements["participant-name-display"].addEventListener("click", () => {
    elements["nickname-input"].value = profileName();
    state.nicknameMessage = "";
    elements["nickname-dialog"].showModal();
    elements["nickname-input"].focus();
});

function authFailure(error) {
    console.error("Erreur d'authentification :", error.code || "erreur inconnue");
    if (error.code === "auth/popup-closed-by-user") return "Connexion annulée.";
    if (error.code === "auth/popup-blocked") return "La fenêtre de connexion a été bloquée par le navigateur.";
    if (error.code === "facebook/login-not-completed") return "Connexion Facebook annulée ou bloquée. Vérifiez les fenêtres contextuelles et réessayez.";
    if (error.code === "auth/account-exists-with-different-credential" || error.code === "auth/email-already-in-use") {
        return "Cette adresse est déjà utilisée avec un autre mode de connexion. Utilisez votre connexion habituelle ; les comptes ne sont pas fusionnés.";
    }
    if (error.code === "auth/operation-not-allowed") return "Ce mode de connexion n'est pas activé dans Firebase.";
    return "Connexion impossible. Vérifiez votre connexion et réessayez.";
}

function cancelSocialLogin() {
    socialAttempt++;
}

function prepareFacebookLogin() {
    if (state.facebookStatus === "ready") return Promise.resolve(true);
    if (facebookPreparation) return facebookPreparation;
    state.facebookStatus = "loading";
    render();
    facebookPreparation = initializeFacebook().then(() => {
        state.facebookStatus = "ready";
        return true;
    }).catch((error) => {
        console.warn("Chargement de Facebook impossible :", error);
        state.facebookStatus = "error";
        if (elements["auth-dialog"].open && !state.busy && !isSocialUser(state.user)) {
            state.authMessage = "Facebook est indisponible. Cliquez sur le bouton Facebook pour réessayer.";
        }
        return false;
    }).finally(() => {
        facebookPreparation = null;
        render();
    });
    return facebookPreparation;
}

async function trySocialLogin() {
    const attempt = ++socialAttempt;
    const response = pendingResponse;
    const uid = state.user?.uid || null;
    const isCurrent = () => attempt === socialAttempt && pendingResponse === response
        && elements["auth-dialog"].open && !state.busy
        && (state.user?.uid || null) === uid && state.user?.isAnonymous !== false && !state.profile.name;
    state.authMessage = "Vérification de la connexion Facebook… Vous pouvez aussi choisir un mode de connexion.";
    render();
    let token = null;
    try {
        if (!await prepareFacebookLogin() || !isCurrent()) return;
        token = await facebookCredential();
    } catch (error) {
        console.warn("Vérification Facebook indisponible :", error.message);
    }
    if (!isCurrent()) return;
    state.authMessage = "";
    render();
    if (token) {
        cancelSocialLogin();
        await runAuthAction(() => state.firebase.connectProviderCredential(state.user, "facebook", token),
            "", "Facebook");
    }
}

function setSocialAutoDisabled(disabled) {
    socialAutoDisabled = disabled;
    try {
        if (disabled) localStorage.setItem("le12jeu-social-auto-disabled", "1");
        else localStorage.removeItem("le12jeu-social-auto-disabled");
    } catch (error) {
        console.warn("Impossible de mémoriser le choix de connexion.", error);
    }
}

async function runAuthAction(action, successMessage, providerName = "") {
    if (state.busy) return;
    const pendingAtStart = pendingResponse;
    state.busy = true;
    state.authMessage = "";
    render();
    let connectedUser = null;
    try {
        const user = await action();
        if (user === null) {
            pendingProviderName = providerName;
            elements["auth-conflict-title"].textContent = `Compte ${providerName} déjà utilisé`;
            elements["auth-conflict-switch"].textContent = `Continuer avec ce compte ${providerName}`;
            elements["auth-conflict-dialog"].showModal();
        } else {
            if ((await state.firebase.currentIdentity())?.uid !== user.uid) {
                throw new Error("Le compte a changé pendant la connexion.");
            }
            identityChanged(user);
            if (providerName) setSocialAutoDisabled(false);
            state.authMessage = successMessage;
            connectedUser = user;
        }
    } catch (error) {
        state.authMessage = authFailure(error);
    } finally {
        state.busy = false;
        render();
    }
    if (connectedUser && providerName && pendingAtStart) {
        while (state.profilePending) await state.profilePending;
        await refreshProfile();
        while (state.profilePending) await state.profilePending;
        if (pendingResponse !== pendingAtStart || !elements["auth-dialog"].open) return;
        if (state.user?.uid !== connectedUser.uid || !state.profileReady) {
            state.authMessage = "Impossible de charger votre profil. Annulez puis réessayez.";
            render();
            return;
        }
        pendingResponse.expectedUid = connectedUser.uid;
        if (state.profile.name) {
            applyPendingResponse(state.profile.name);
        } else {
            elements["participant-name"].value = suggestedProfileName(connectedUser);
            render();
            elements["participant-name"].focus();
        }
    } else {
        if (connectedUser && !pendingAtStart && elements["auth-dialog"].open) {
            elements["auth-dialog"].close();
        }
        refreshProfile();
    }
}

elements["auth-google"].addEventListener("click", () => {
    cancelSocialLogin();
    runAuthAction(() => state.firebase.connectProvider(state.user, "google"), "", "Google");
});
elements["auth-facebook"].addEventListener("click", () => {
    if (!facebookLoginEnabled) return;
    cancelSocialLogin();
    if (state.facebookStatus !== "ready") {
        state.authMessage = "Chargement de Facebook…";
        prepareFacebookLogin().then((ready) => {
            if (ready && elements["auth-dialog"].open && !state.busy && !isSocialUser(state.user)) {
                state.authMessage = "Facebook est prêt. Cliquez sur le bouton Facebook pour continuer.";
                render();
            }
        });
        return;
    }
    runAuthAction(async () => {
        const token = await facebookLogin();
        return state.firebase.connectProviderCredential(state.user, "facebook", token);
    }, "", "Facebook");
});
elements["auth-conflict-switch"].addEventListener("click", () => {
    elements["auth-conflict-dialog"].close();
    runAuthAction(() => state.firebase.useExistingProviderAccount(), `Connexion ${pendingProviderName} réussie. Les réponses anonymes n'ont pas été transférées.`, pendingProviderName);
});
function cancelProviderSwitch() {
    state.firebase.cancelProviderSwitch();
    elements["auth-conflict-dialog"].close();
    state.authMessage = `Connexion ${pendingProviderName} annulée. Connectez-vous pour répondre.`;
    render();
}
elements["auth-conflict-cancel"].addEventListener("click", cancelProviderSwitch);
elements["auth-conflict-dialog"].addEventListener("cancel", (event) => {
    event.preventDefault();
    cancelProviderSwitch();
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
        const user = await ensureUser();
        await state.firebase.renameParticipation(user, selected, name, Boolean(state.profile.responses[selected.id]), subscription);
        assertCurrentUser(user);
        state.profile.name = name;
        if (state.profile.responses[selected.id]) {
            const current = cacheEntry("event", selected.id).entries?.find((entry) => entry.id === user.uid);
            if (current) updateCache("event", selected.id, user.uid, { ...current, name });
        }
        if (subscription) {
            state.profile.subscriptions[selected.recurringKey] = { ...subscription, name };
            updateCache("activity", selected.recurringKey, user.uid, { ...subscription, name });
        }
        state.message = "Prénom ou pseudo modifié.";
        elements["nickname-dialog"].close();
    } catch (error) {
        console.error("Erreur de modification du pseudo :", error);
        state.nicknameMessage = `Modification non confirmée : ${error.message || "vérifiez votre connexion et réessayez."}`;
    } finally {
        state.busy = false;
        render();
        refreshProfile();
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

elements["open-planning"].addEventListener("click", () => setPlanning(true));

window.addEventListener("online", () => { loadVisible(); refreshProfile(); render(); });
window.addEventListener("offline", render);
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
            return [`fc-response-${info.event.extendedProps.response}`, ...(info.event.extendedProps.selected ? ["fc-event-selected"] : [])];
        },
        eventDidMount(info) {
            if (info.event.allDay) info.el.classList.add("fc-event-allday");
        }
    });
    calendar.render();
    setPlanning(false);
    elements["open-planning"].disabled = false;
    render();
    setInterval(() => {
        if (updateUpcoming()) render();
        if (!document.hidden) {
            loadVisible();
            refreshProfile();
        }
    }, 60000);
    try {
        state.firebase = await import("./participations.mjs?v=20261226-4");
        state.firebase.observeIdentity(identityChanged);
        loadVisible();
        render();
    } catch (error) {
        console.error("Firebase est indisponible :", error);
        state.firebaseError = "Le service de participation est indisponible. Rechargez la page.";
        elements["auth-status"].dataset.state = "error";
        render();
    }
}

start().catch((error) => {
    console.error("Erreur de chargement de l'agenda :", error);
    elements["auth-status"].dataset.state = "error";
    elements["auth-status"].textContent = "Connexion indisponible : l'agenda n'a pas pu être chargé.";
    elements["agenda-status"].textContent = `Erreur de chargement de l'agenda : ${error.message}`;
    elements["fullcalendar-agenda"].textContent = "Impossible d'afficher l'agenda.";
});
