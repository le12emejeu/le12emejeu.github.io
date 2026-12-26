import assert from "node:assert/strict";
import test from "node:test";
import { facebookCredential, suggestedProfileName } from "../social-login.mjs";

test("le nom social est proposé uniquement lorsqu'il est disponible et respecte la limite", () => {
    assert.equal(suggestedProfileName({ displayName: "  Marie  Dupont  ", providerData: [] }), "Marie Dupont");
    assert.equal(suggestedProfileName({
        displayName: null,
        providerData: [{ providerId: "facebook.com", displayName: "Camille Martin" }]
    }), "Camille Martin");
    assert.equal(suggestedProfileName({ displayName: null, providerData: [] }), "");
    assert.equal(suggestedProfileName({ displayName: "1234567890123456789😀" }), "1234567890123456789");
    assert.equal(suggestedProfileName({ displayName: "Un nom beaucoup trop long pour le champ" }), "Un nom beaucoup trop");
});

test("Facebook ne fournit un jeton que si l'application est autorisée", async () => {
    let response = { status: "connected", authResponse: { accessToken: "test-token" } };
    let initializations = 0;
    globalThis.window = {
        FB: {
            init: () => { initializations++; },
            getLoginStatus: (callback) => callback(response)
        }
    };
    globalThis.document = {
        createElement: () => ({}),
        head: { append: (script) => queueMicrotask(() => script.onload()) }
    };
    assert.equal(await facebookCredential(), "test-token");
    response = { status: "not_authorized" };
    assert.equal(await facebookCredential(), null);
    response = { status: "connected" };
    assert.equal(await facebookCredential(), null);
    assert.equal(initializations, 1);
});
