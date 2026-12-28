import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../agenda.js", import.meta.url), "utf8");
const importsRemoved = source.replace(/^import\s*\{[\s\S]*?\}\s*from\s*"[^"]+";\s*/gm, "");
const startup = importsRemoved.lastIndexOf("\nstart().catch(");
assert.notEqual(startup, -1);

function createHarness(responses) {
    const timers = new Map();
    const errors = [];
    let nextTimer = 0;
    let calls = 0;
    const context = vm.createContext({
        document: { getElementById: () => ({ addEventListener() {} }), addEventListener() {} },
        window: { addEventListener() {} },
        console: { error: (...args) => errors.push(args) },
        AbortSignal,
        fetch: async () => {
            const response = responses[calls++];
            if (response instanceof Error) throw response;
            return response;
        },
        parsePresences: (text) => {
            if (text === "invalid") throw new Error("CSV invalide");
            return { dates: new Map([["2027-01-12", new Map()]]), notes: new Map(), ignoredHeaders: [] };
        },
        setTimeout: (callback, delay) => {
            const id = ++nextTimer;
            timers.set(id, { callback, delay });
            return id;
        },
        clearTimeout: (id) => timers.delete(id)
    });
    vm.runInContext(`${importsRemoved.slice(0, startup)}
        render = () => {};
        updateUpcoming = () => {};
        globalThis.loadPresences = loadPresences;
        globalThis.state = state;
    `, context);
    return { context, timers, errors, calls: () => calls };
}

function response(status, text = "valid", contentType = "text/csv") {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => contentType },
        text: async () => text
    };
}

test("une erreur réseau déclenche un seul nouvel essai différé sans bloquer l'état d'erreur", async () => {
    const { context, timers, calls } = createHarness([new TypeError("réseau"), response(200)]);
    await context.loadPresences(true);
    assert.equal(context.state.presenceError, true);
    assert.equal(context.state.presenceLoading, false);
    assert.equal(calls(), 1);
    assert.equal(timers.size, 1);
    const [timerId, timer] = [...timers][0];
    assert.equal(timer.delay, 5000);
    timers.delete(timerId);
    timer.callback();
    await context.state.pending;
    assert.equal(calls(), 2);
    assert.equal(context.state.presenceError, false);
    assert.equal(context.state.presences.has("2027-01-12"), true);
    assert.equal(timers.size, 0);
});

test("les erreurs temporaires sont retentées une seule fois", async () => {
    const interruptedBody = { ...response(200), text: async () => { throw new TypeError("réseau"); } };
    for (const failedResponse of [response(429), response(503), interruptedBody]) {
        const { context, timers, calls } = createHarness([failedResponse, new TypeError("réseau")]);
        await context.loadPresences(true);
        assert.equal(timers.size, 1);
        const [timerId, timer] = [...timers][0];
        timers.delete(timerId);
        timer.callback();
        await context.state.pending;
        assert.equal(calls(), 2);
        assert.equal(context.state.presenceError, true);
        assert.equal(timers.size, 0);
    }
});

test("les erreurs permanentes ne sont pas retentées et un chargement anticipé annule la minuterie", async () => {
    for (const failedResponse of [response(403), response(200, "invalid"), response(200, "", "text/html")]) {
        const { context, timers } = createHarness([failedResponse]);
        await context.loadPresences(true);
        assert.equal(context.state.presenceError, true);
        assert.equal(timers.size, 0);
    }

    const { context, timers, calls } = createHarness([new TypeError("réseau"), response(200)]);
    await context.loadPresences(true);
    assert.equal(timers.size, 1);
    await context.loadPresences(true);
    assert.equal(calls(), 2);
    assert.equal(timers.size, 0);
    assert.equal(context.state.presenceError, false);
});

test("deux demandes simultanées partagent la même requête", async () => {
    let resolveResponse;
    const pendingResponse = new Promise((resolve) => { resolveResponse = resolve; });
    const { context, calls } = createHarness([pendingResponse]);
    const first = context.loadPresences(true);
    const second = context.loadPresences(true);
    assert.equal(calls(), 1);
    resolveResponse(response(200));
    await Promise.all([first, second]);
    assert.equal(context.state.presenceError, false);
});
