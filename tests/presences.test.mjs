import assert from "node:assert/strict";
import test from "node:test";
import { parseCsv, parsePresences } from "../presences.mjs";

const now = new Date("2026-12-28T12:00:00Z");
const header = "Prénom,Jeux apportés / Note,Ven 08/01,Mar 12/01";

test("le CSV gère les champs entre guillemets, virgules et retours à la ligne", () => {
    assert.deepEqual(parseCsv('\uFEFFa,b\r\n"Alice, B.","Jeu ""test""\nSuite"\r\n'), [
        ["a", "b"], ["Alice, B.", 'Jeu "test"\nSuite']
    ]);
    assert.throws(() => parseCsv('a,"incomplet'), /non terminé/);
});

test("les réponses renseignées sont associées aux dates, sans compter les cellules vides", () => {
    const text = `${header}\nNote,remarque,,\nAlice,,Oui,Peut-être\nBob,,Non,\nAlice,,Oui,Non\n`;
    const result = parsePresences(text, now);
    assert.deepEqual([...result.dates.keys()], ["2027-01-08", "2027-01-12"]);
    assert.deepEqual([...result.dates.get("2027-01-08").values()], [
        { name: "Alice", status: "going" }, { name: "Bob", status: "absent" }, { name: "Alice", status: "going" }
    ]);
    assert.deepEqual([...result.dates.get("2027-01-12").values()], [
        { name: "Alice", status: "maybe" }, { name: "Alice", status: "absent" }
    ]);
});

test("les notes et réponses suivent les dates après suppression de la colonne B", () => {
    const text = 'Prénom,Ven 08/01,Mar 12/01\n"Note, remarque","Jeux prévus\nà 19h",\nAlice,Oui,Non\nBob,,Peut-être\n';
    const result = parsePresences(text, now);
    assert.deepEqual([...result.notes], [["2027-01-08", "Jeux prévus\nà 19h"]]);
    assert.deepEqual([...result.dates.get("2027-01-08").values()], [{ name: "Alice", status: "going" }]);
    assert.deepEqual([...result.dates.get("2027-01-12").values()], [
        { name: "Alice", status: "absent" }, { name: "Bob", status: "maybe" }
    ]);
});

test("les notes fonctionnent aussi avec l'ancienne colonne B et sans ligne de remarque", () => {
    const old = parsePresences(`${header}\n"Note, remarque",,Ancien format,\nAlice,,Oui,\n`, now);
    assert.equal(old.notes.get("2027-01-08"), "Ancien format");
    const noNote = parsePresences("Prénom,Ven 08/01\nAlice,Oui\n", now);
    assert.equal(noNote.notes.size, 0);
    assert.equal(noNote.dates.get("2027-01-08").size, 1);
    assert.throws(() => parsePresences('Prénom,Ven 08/01\n"Note, remarque",A\nNote,B\n', now), /Plusieurs lignes/);
});

test("les dates sans année sont limitées aux dix prochains mois et vérifient le jour", () => {
    const result = parsePresences(
        "Prénom,Jeux apportés / Note,Mar 22/12,Ven 08/01,Sam 11/09,Mar 30/11,Mar 08/01\nNote,,,,,,",
        now
    );
    assert.deepEqual([...result.dates.keys()], ["2027-01-08", "2027-09-11"]);
    assert.deepEqual(result.ignoredHeaders, ["Mar 22/12", "Mar 30/11", "Mar 08/01"]);
});

test("la limite de dix mois inclut le dernier jour, même après un mois plus court", () => {
    const result = parsePresences(
        "Prénom,Jeux apportés / Note,Mar 30/11,Mer 01/12\nNote,,,",
        new Date("2027-01-31T12:00:00Z")
    );
    assert.deepEqual([...result.dates.keys()], ["2027-11-30"]);
    assert.deepEqual(result.ignoredHeaders, ["Mer 01/12"]);
});

test("un tableur incorrect ou une réponse non reconnue ne produit pas de comptage trompeur", () => {
    assert.throws(() => parsePresences("<html>Connexion</html>", now), /Structure/);
    assert.throws(() => parsePresences(`${header}\nNote,,\nAlice,,Incertain`, now), /Réponse invalide/);
    assert.throws(() => parsePresences(`${header}\nNote,,\n,,Oui`, now), /Prénom manquant/);
    assert.throws(() => parsePresences(`${header}\nNote,,\nAlice,,,,Oui`, now), /ne possède pas de date/);
    assert.throws(() => parsePresences("Prénom,Jeux apportés / Note,Ven 31/02\nNote,,", now), /Date invalide/);
    assert.throws(() => parsePresences("Prénom,Jeux apportés / Note,Ven 08/01,Ven 08/01\nNote,,,", now), /plusieurs fois/);
});
