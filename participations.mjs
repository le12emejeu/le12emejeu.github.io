import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
    FacebookAuthProvider, getAuth, GoogleAuthProvider, linkWithCredential, linkWithPopup, onIdTokenChanged,
    signInWithCredential, signInWithPopup, signOut
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
    collection, deleteField, doc, getDocFromServer, getDocsFromServer, getFirestore, Timestamp, writeBatch
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { oneMonthAfter } from "./agenda-core.mjs";

const app = initializeApp({
    apiKey: "AIzaSyBGk1VlqgSd8wUQ_JVJ3SGnZG1ccRzmjVM",
    authDomain: "le12emejeu-calendrier.firebaseapp.com",
    projectId: "le12emejeu-calendrier",
    storageBucket: "le12emejeu-calendrier.firebasestorage.app",
    messagingSenderId: "510513477962",
    appId: "1:510513477962:web:3156ff853a9aa8f72a69b3"
});
const db = getFirestore(app);
const auth = getAuth(app);
let pendingProviderSwitch = null;

export async function currentIdentity() {
    await auth.authStateReady();
    return auth.currentUser;
}

export function observeIdentity(callback) {
    return onIdTokenChanged(auth, callback);
}

export async function connectProvider(user, providerName) {
    const Provider = { google: GoogleAuthProvider, facebook: FacebookAuthProvider }[providerName];
    if (!Provider) throw new Error("Fournisseur de connexion inconnu.");
    pendingProviderSwitch = null;
    try {
        return (user?.isAnonymous
            ? await linkWithPopup(user, new Provider())
            : await signInWithPopup(auth, new Provider())).user;
    } catch (error) {
        if (error.code === "auth/credential-already-in-use") {
            pendingProviderSwitch = { Provider, credential: Provider.credentialFromError(error) };
            return null;
        }
        throw error;
    }
}

export async function connectProviderCredential(user, providerName, token) {
    const Provider = { google: GoogleAuthProvider, facebook: FacebookAuthProvider }[providerName];
    if (!Provider || !token) throw new Error("Identifiant de connexion invalide.");
    const credential = Provider.credential(token);
    pendingProviderSwitch = null;
    try {
        return (user?.isAnonymous
            ? await linkWithCredential(user, credential)
            : await signInWithCredential(auth, credential)).user;
    } catch (error) {
        if (error.code === "auth/credential-already-in-use") {
            pendingProviderSwitch = { Provider, credential };
            return null;
        }
        throw error;
    }
}

export async function useExistingProviderAccount() {
    if (!pendingProviderSwitch) throw new Error("La connexion a expiré. Réessayez.");
    const { Provider, credential } = pendingProviderSwitch;
    pendingProviderSwitch = null;
    return (credential
        ? await signInWithCredential(auth, credential)
        : await signInWithPopup(auth, new Provider())).user;
}

export function cancelProviderSwitch() {
    pendingProviderSwitch = null;
}

export async function disconnect() {
    await signOut(auth);
}

function profileRef(uid) {
    return doc(db, "profiles", uid);
}

function registrationRef(eventId, uid) {
    return doc(db, "events", eventId, "participations", uid);
}

function subscriptionRef(activity, uid) {
    return doc(db, "activities", activity, "subscriptions", uid);
}

export async function readProfile(user) {
    const snapshot = await getDocFromServer(profileRef(user.uid));
    const data = snapshot.data();
    return { name: data?.name || "", responses: data?.responses || {}, subscriptions: data?.subscriptions || {} };
}

export async function readParticipants(kind, key) {
    const ref = kind === "event"
        ? collection(db, "events", key, "participations")
        : collection(db, "activities", key, "subscriptions");
    const snapshot = await getDocsFromServer(ref);
    return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
}

export async function saveResponse(user, event, name, status, expiredIds = []) {
    const batch = writeBatch(db);
    const response = { status, date: event.date };
    const responses = Object.fromEntries(expiredIds.map((id) => [id, deleteField()]));
    responses[event.id] = response;
    batch.set(profileRef(user.uid), { name, responses }, { merge: true });
    batch.set(registrationRef(event.id, user.uid), {
        name, status, subscriptionVersion: "", expiresAt: Timestamp.fromDate(oneMonthAfter(event.actualDate))
    });
    await batch.commit();
    return response;
}

export async function clearResponse(user, event, name) {
    const batch = writeBatch(db);
    batch.set(profileRef(user.uid), { name, responses: { [event.id]: deleteField() } }, { merge: true });
    batch.delete(registrationRef(event.id, user.uid));
    await batch.commit();
}

export async function saveSubscription(user, event, name, startDate) {
    const subscription = { name, version: crypto.randomUUID(), startDate, endDate: "" };
    const batch = writeBatch(db);
    const profile = {
        name, subscriptions: { [event.recurringKey]: subscription }, responses: { [event.id]: deleteField() }
    };
    batch.set(profileRef(user.uid), profile, { merge: true });
    batch.set(subscriptionRef(event.recurringKey, user.uid), subscription);
    batch.delete(registrationRef(event.id, user.uid));
    await batch.commit();
    return subscription;
}

export async function stopSubscription(user, event, subscription) {
    const stopped = { ...subscription, endDate: event.date };
    const batch = writeBatch(db);
    batch.set(profileRef(user.uid), { subscriptions: { [event.recurringKey]: stopped } }, { merge: true });
    batch.set(subscriptionRef(event.recurringKey, user.uid), stopped);
    await batch.commit();
    return stopped;
}

export async function renameParticipation(user, event, name, hasResponse, subscription) {
    const batch = writeBatch(db);
    const profile = { name };
    if (subscription) profile.subscriptions = { [event.recurringKey]: { ...subscription, name } };
    batch.set(profileRef(user.uid), profile, { merge: true });
    if (hasResponse) batch.update(registrationRef(event.id, user.uid), { name });
    if (subscription) {
        batch.update(subscriptionRef(event.recurringKey, user.uid), { name });
    }
    await batch.commit();
}
