import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, deleteField, doc, getDoc, setDoc, Timestamp, writeBatch } from "firebase/firestore";

let environment;
let alice;
let bob;
let publicDb;
const expiry = Timestamp.fromDate(new Date(Date.now() + 86400000));
const going = { name: "Alice", status: "going", subscriptionVersion: "", expiresAt: expiry };
const subscription = { name: "Alice", version: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", startDate: "2027-01-01", endDate: "" };

before(async () => {
    environment = await initializeTestEnvironment({
        projectId: "demo-le12emejeu",
        firestore: { rules: await readFile("firestore.rules", "utf8") }
    });
    alice = environment.authenticatedContext("alice").firestore();
    bob = environment.authenticatedContext("bob").firestore();
    publicDb = environment.unauthenticatedContext().firestore();
});
after(async () => environment?.cleanup());

test("un participant peut écrire ses propres données, et la lecture est publique", async () => {
    const mine = doc(alice, "events", "event_1", "participations", "alice");
    const activity = doc(alice, "activities", "jeux-2", "subscriptions", "alice");
    await assertSucceeds(setDoc(mine, going));
    await assertSucceeds(setDoc(activity, subscription));
    await assertSucceeds(getDoc(doc(publicDb, "events", "event_1", "participations", "alice")));
    await assertSucceeds(getDoc(doc(publicDb, "activities", "jeux-2", "subscriptions", "alice")));
    await assertFails(setDoc(doc(publicDb, "events", "event_1", "participations", "alice"), going));
    await assertFails(setDoc(doc(bob, "events", "event_1", "participations", "alice"), { ...going, name: "Bob" }));
    await assertFails(deleteDoc(doc(bob, "activities", "jeux-2", "subscriptions", "alice")));
    await assertSucceeds(deleteDoc(mine));
});

test("les règles refusent les données et chemins inattendus", async () => {
    const mine = doc(alice, "events", "event_2", "participations", "alice");
    await assertFails(setDoc(mine, { ...going, name: "" }));
    await assertFails(setDoc(mine, { ...going, extra: true }));
    await assertSucceeds(setDoc(mine, { ...going, status: "absent", subscriptionVersion: "" }));
    await assertSucceeds(setDoc(mine, { ...going, status: "maybe", subscriptionVersion: "" }));
    await assertSucceeds(setDoc(mine, { ...going, status: "unanswered", subscriptionVersion: "" }));
    await assertFails(setDoc(mine, { ...going, status: "unanswered", subscriptionVersion: subscription.version }));
    await assertFails(setDoc(mine, { ...going, status: "unknown", subscriptionVersion: "" }));
    await assertFails(setDoc(mine, { ...going, expiresAt: Timestamp.fromDate(new Date(0)) }));
    await assertFails(setDoc(doc(alice, "activities", "jeux-3", "subscriptions", "alice"), subscription));
    await assertFails(setDoc(doc(alice, "unknown", "alice"), { name: "Alice" }));
    await assertSucceeds(setDoc(mine, { ...going, status: "absent", subscriptionVersion: subscription.version }));
});

test("le profil privé et les réponses publiques peuvent être mis à jour ensemble", async () => {
    const profile = doc(alice, "profiles", "alice");
    const participation = doc(alice, "events", "event_batch", "participations", "alice");
    const batch = writeBatch(alice);
    batch.set(profile, { name: "Alice", responses: { event_batch: { status: "maybe", date: "2027-01-08" } } }, { merge: true });
    batch.set(participation, { ...going, status: "maybe" });
    await assertSucceeds(batch.commit());
    await assertFails(getDoc(doc(bob, "profiles", "alice")));
    await assertFails(setDoc(doc(bob, "profiles", "alice"), { name: "Bob" }));
    await assertSucceeds(setDoc(profile, { responses: { event_batch: deleteField() } }, { merge: true }));
    await assertFails(setDoc(profile, { name: "Alice", extra: true }));
    await assertFails(setDoc(doc(alice, "activities", "jeux-2", "subscriptions", "alice"), { ...subscription, endDate: "incorrect" }));
});

test("abonner puis arrêter une série conserve les réponses ponctuelles des autres dates", async () => {
    const profile = doc(alice, "profiles", "alice");
    const first = doc(alice, "events", "event_first", "participations", "alice");
    const later = doc(alice, "events", "event_later", "participations", "alice");
    const activity = doc(alice, "activities", "tests-5", "subscriptions", "alice");
    await assertSucceeds(setDoc(profile, { name: "Alice", responses: {
        event_first: { status: "maybe", date: "2027-01-08" },
        event_later: { status: "absent", date: "2027-01-15" }
    } }));
    await assertSucceeds(setDoc(first, { ...going, status: "maybe" }));
    await assertSucceeds(setDoc(later, { ...going, status: "absent" }));
    const join = writeBatch(alice);
    join.set(profile, { name: "Alice", responses: { event_first: deleteField() },
        subscriptions: { "tests-5": subscription } }, { merge: true });
    join.set(activity, subscription);
    join.delete(first);
    await assertSucceeds(join.commit());
    const stop = writeBatch(alice);
    const stopped = { ...subscription, endDate: "2027-01-15" };
    stop.set(profile, { subscriptions: { "tests-5": stopped } }, { merge: true });
    stop.set(activity, stopped);
    await assertSucceeds(stop.commit());
    const result = (await getDoc(profile)).data();
    if (result.responses.event_first || result.responses.event_later?.status !== "absent"
        || result.subscriptions["tests-5"].endDate !== "2027-01-15") throw new Error("État récurrent incorrect");
    await assertSucceeds(getDoc(later));
});

test("un nouvel utilisateur peut s'abonner sans réponse ponctuelle préalable", async () => {
    const charlie = environment.authenticatedContext("charlie").firestore();
    const profile = doc(charlie, "profiles", "charlie");
    const first = doc(charlie, "events", "event_new", "participations", "charlie");
    const activity = doc(charlie, "activities", "tests-2", "subscriptions", "charlie");
    const item = { ...subscription, name: "Charlie" };
    const batch = writeBatch(charlie);
    batch.set(profile, { name: "Charlie", responses: { event_new: deleteField() },
        subscriptions: { "tests-2": item } }, { merge: true });
    batch.set(activity, item);
    batch.delete(first);
    await assertSucceeds(batch.commit());
    const result = (await getDoc(profile)).data();
    if (result.subscriptions["tests-2"].name !== "Charlie") throw new Error("Abonnement manquant");
});

test("les pseudos de 20 caractères sont acceptés, mais pas ceux de 21 caractères", async () => {
    const mine = doc(alice, "events", "event_3", "participations", "alice");
    const activity = doc(alice, "activities", "jeux-5", "subscriptions", "alice");
    await assertSucceeds(setDoc(mine, { ...going, name: "a".repeat(20) }));
    await assertSucceeds(setDoc(activity, { ...subscription, name: "a".repeat(20) }));
    await assertFails(setDoc(mine, { ...going, name: "a".repeat(21) }));
    await assertFails(setDoc(activity, { ...subscription, name: "a".repeat(21) }));
    await assertSucceeds(setDoc(mine, { ...going, name: "é".repeat(20) }));
});
