import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteApp, initializeApp } from "firebase/app";
import {
    connectAuthEmulator, getAuth, GoogleAuthProvider, linkWithCredential,
    signInAnonymously, signInWithCredential
} from "firebase/auth";
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc } from "firebase/firestore";

test("lier Google conserve l'UID anonyme et permet la récupération sur un autre navigateur", async () => {
    const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
    assert.match(authHost || "", /^(127\.0\.0\.1|localhost):\d+$/);
    assert.match(firestoreHost || "", /^(127\.0\.0\.1|localhost):\d+$/);
    const projectId = "demo-le12emejeu";
    const environment = await initializeTestEnvironment({
        projectId,
        firestore: { rules: await readFile("firestore.rules", "utf8") }
    });
    const apps = [];
    function browser(name) {
        const app = initializeApp({ projectId, apiKey: "fake-api-key" }, name);
        apps.push(app);
        const auth = getAuth(app);
        connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
        const db = getFirestore(app);
        const [host, port] = firestoreHost.split(":");
        connectFirestoreEmulator(db, host, Number(port));
        return { auth, db };
    }
    try {
        const first = browser("ancien-navigateur");
        const second = browser("nouveau-navigateur");
        const anonymous = (await signInAnonymously(first.auth)).user;
        const uid = anonymous.uid;
        await environment.withSecurityRulesDisabled(async (context) => {
            await setDoc(doc(context.firestore(), "profiles", uid), {
                name: "Alice", responses: { evenement: { status: "going", date: "2027-01-08" } }
            });
        });
        const profile = doc(first.db, "profiles", uid);
        await assertFails(setDoc(profile, { name: "Non autorisé" }));
        const credential = GoogleAuthProvider.credential(JSON.stringify({
            sub: "google-alice-test", email: "alice@example.test", email_verified: true
        }));
        const linked = (await linkWithCredential(anonymous, credential)).user;
        assert.equal(linked.uid, uid);
        assert.equal(linked.isAnonymous, false);
        await assertSucceeds(setDoc(profile, { name: "Alice", responses: {
            evenement: { status: "going", date: "2027-01-08" }
        } }));
        const recovered = (await signInWithCredential(second.auth, credential)).user;
        assert.equal(recovered.uid, uid);
        const recoveredProfile = doc(second.db, "profiles", uid);
        assert.equal((await getDoc(recoveredProfile)).data().responses.evenement.status, "going");
        await assertSucceeds(setDoc(recoveredProfile, { name: "Alice", responses: {
            evenement: { status: "maybe", date: "2027-01-08" }
        } }));
    } finally {
        await Promise.all(apps.map((app) => deleteApp(app)));
        await environment.cleanup();
    }
});
