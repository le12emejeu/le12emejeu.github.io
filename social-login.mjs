const facebookAppId = "2596713190822534";
const scripts = new Map();
let facebookInitialized = false;

export function suggestedProfileName(user) {
    const names = [user?.displayName, ...(user?.providerData || [])
        .filter(({ providerId }) => providerId === "google.com" || providerId === "facebook.com")
        .map(({ displayName }) => displayName)];
    const name = names.find((value) => typeof value === "string" && value.trim());
    return name ? name.replace(/\s+/g, " ").trim().slice(0, 20).replace(/[\uD800-\uDBFF]$/, "").trimEnd() : "";
}

function loadScript(url) {
    if (!scripts.has(url)) {
        const loading = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = url;
            script.async = true;
            script.onload = resolve;
            script.onerror = () => reject(new Error(`Impossible de charger ${new URL(url).hostname}.`));
            document.head.append(script);
        });
        scripts.set(url, loading);
        loading.catch(() => scripts.delete(url));
    }
    return scripts.get(url);
}

function withTimeout(promise, message) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), 3000); })
    ]).finally(() => clearTimeout(timer));
}

export async function facebookCredential() {
    await withTimeout(loadScript("https://connect.facebook.net/fr_FR/sdk.js"), "Facebook ne répond pas.");
    if (!window.FB) throw new Error("Le SDK Facebook est indisponible.");
    if (!facebookInitialized) {
        window.FB.init({ appId: facebookAppId, cookie: true, xfbml: false, version: "v24.0" });
        facebookInitialized = true;
    }
    const response = await withTimeout(new Promise((resolve) => window.FB.getLoginStatus(resolve)),
        "La vérification Facebook a expiré.");
    return response.status === "connected" ? response.authResponse?.accessToken || null : null;
}
