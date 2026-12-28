import assert from "node:assert/strict";
import test from "node:test";
import ICAL from "ical.js";
import {
    activeSubscription, activityFromDescription, attendanceForEvent, attendanceGroups, formatEventTitle, formatOccurrence, formatPlanningOccurrence,
    isUpcoming, occurrencesBetween, parseCalendar, participantsForEvent, responseForEvent,
    withoutActivityMarker, oneMonthAfter, upcomingOccurrences
} from "../agenda-core.mjs";

const timezone = `BEGIN:VTIMEZONE
TZID:Europe/Paris
BEGIN:DAYLIGHT
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
END:VTIMEZONE`;

function expand(events, start = "2027-03-01T00:00:00Z", end = "2027-05-01T00:00:00Z") {
    const text = `BEGIN:VCALENDAR\nVERSION:2.0\n${timezone}\n${events}\nEND:VCALENDAR`;
    return occurrencesBetween(ICAL, parseCalendar(ICAL, text), new Date(start), new Date(end));
}

test("les occurrences respectent l'heure de Paris et le changement d'heure", () => {
    const occurrences = expand(`BEGIN:VEVENT
UID:soir@example.com
DTSTART;TZID=Europe/Paris:20270323T190000
DTEND;TZID=Europe/Paris:20270323T220000
RRULE:FREQ=WEEKLY;COUNT=2
DESCRIPTION:[TAG:soiree-jeux] Jeux
SUMMARY:Soirée
END:VEVENT`);
    assert.deepEqual(occurrences.map((event) => event.actualDate.toISOString()), [
        "2027-03-23T18:00:00.000Z", "2027-03-30T17:00:00.000Z"
    ]);
    assert.equal(occurrences[0].recurringKey, "soiree-jeux-2");
    assert.match(formatOccurrence(occurrences[1]), /19:00|19 h 00|19h00/);
    assert.doesNotMatch(formatOccurrence(occurrences[1]), /heure de Paris/);
    assert.equal(occurrences[0].description, "Jeux");
});

test("le planning affiche l'heure de début à Paris ou une journée entière", () => {
    assert.equal(formatPlanningOccurrence({
        date: "2027-01-08", actualDate: new Date("2027-01-08T18:00:00Z"), allDay: false
    }), "vendredi 8 janvier à 19h00");
    assert.equal(formatPlanningOccurrence({
        date: "2027-03-30", actualDate: new Date("2027-03-29T22:05:00Z"), allDay: false
    }), "mardi 30 mars à 00h05");
    assert.equal(formatPlanningOccurrence({ date: "2027-01-08", allDay: true }), "vendredi 8 janvier (journée entière)");
});

test("les titres affichés sont tronqués à partir de la mention d'horaire", () => {
    assert.equal(formatEventTitle("Après-midi jeux de société à partir de 14h avec le 12eme jeu"), "Après-midi jeux de société");
    assert.equal(formatEventTitle("Soirée À PARTIR DE 19h"), "Soirée");
    assert.equal(formatEventTitle("Festival de jeux"), "Festival de jeux");
    assert.equal(formatEventTitle("À partir de 14h"), "À partir de 14h");
});

test("une occurrence déplacée conserve son identité et remplace l'originale", () => {
    const series = `BEGIN:VEVENT
UID:serie@example.com
DTSTART;TZID=Europe/Paris:20270323T190000
RRULE:FREQ=WEEKLY;COUNT=2
DESCRIPTION:[TAG:jeux]
SUMMARY:Jeux
END:VEVENT`;
    const original = expand(series);
    const moved = expand(`${series}
BEGIN:VEVENT
UID:serie@example.com
RECURRENCE-ID;TZID=Europe/Paris:20270330T190000
DTSTART;TZID=Europe/Paris:20270331T200000
SUMMARY:Jeux déplacés
END:VEVENT`);
    assert.equal(moved.length, 2);
    assert.equal(moved[1].id, original[1].id);
    assert.equal(moved[1].date, "2027-03-31");
    assert.equal(moved[1].recurringKey, null);
});

test("les exclusions et annulations ne sont pas proposées à l'inscription", () => {
    const text = `BEGIN:VCALENDAR\nVERSION:2.0\n${timezone}
BEGIN:VEVENT
UID:annulations
DTSTART;TZID=Europe/Paris:20270323T190000
RRULE:FREQ=WEEKLY;COUNT=3
EXDATE;TZID=Europe/Paris:20270330T190000
SUMMARY:Jeux
END:VEVENT
BEGIN:VEVENT
UID:annulations
RECURRENCE-ID;TZID=Europe/Paris:20270406T190000
STATUS:CANCELLED
END:VEVENT
END:VCALENDAR`;
    const parsed = parseCalendar(ICAL, text);
    const start = new Date("2027-03-01T00:00:00Z");
    const end = new Date("2027-05-01T00:00:00Z");
    assert.deepEqual(occurrencesBetween(ICAL, parsed, start, end).map((event) => event.date), ["2027-03-23"]);
    assert.deepEqual(upcomingOccurrences(ICAL, parsed, 20, start).events.map((event) => event.date), ["2027-03-23"]);
});

test("les inscriptions ponctuelles et les exceptions se combinent sans doublon", () => {
    const subs = [{ id: "alice", name: "Alice", version: "v1" }, { id: "bob", name: "Bob", version: "v2" }];
    const registrations = [
        { id: "alice", name: "Alice", status: "absent", subscriptionVersion: "v1" },
        { id: "bob", name: "Bobby", status: "going" },
        { id: "eve", name: "Eve", status: "going" }
    ];
    assert.deepEqual([...participantsForEvent(registrations, subs)], [["bob", "Bobby"], ["eve", "Eve"]]);
    subs[0].version = "v3";
    assert.equal(participantsForEvent(registrations, subs).get("alice"), "Alice");
});

test("les réponses ponctuelles priment sur la récurrence et l'arrêt exclut la date choisie", () => {
    const subscription = { name: "Alice", startDate: "2027-03-01", endDate: "2027-03-30" };
    const event = { id: "event", recurringKey: "jeux-2", date: "2027-03-23" };
    assert.equal(activeSubscription(subscription, event.date), true);
    assert.equal(responseForEvent(event, {}, { "jeux-2": subscription }), "going");
    assert.equal(responseForEvent(event, { event: { status: "maybe" } }, { "jeux-2": subscription }), "maybe");
    assert.equal(responseForEvent({ ...event, date: "2027-03-30" }, {}, { "jeux-2": subscription }), null);
    assert.equal(responseForEvent({ ...event, date: "2027-03-30" }, { event: { status: "absent" } }, { "jeux-2": subscription }), "absent");
});

test("désactiver une réponse récurrente exclut uniquement la séance des participants", () => {
    const subscription = { id: "alice", name: "Alice", startDate: "2027-03-01", endDate: "" };
    const event = { id: "event", recurringKey: "jeux-2", date: "2027-03-23" };
    const registrations = [{ id: "alice", name: "Alice", status: "unanswered" }];
    assert.equal(responseForEvent(event, { event: { status: "unanswered" } }, { "jeux-2": subscription }), "unanswered");
    assert.equal(attendanceForEvent(event, registrations, [subscription]).size, 0);
    assert.equal(participantsForEvent(registrations, [subscription]).size, 0);
    const next = { ...event, id: "next", date: "2027-03-30" };
    assert.equal(responseForEvent(next, { event: { status: "unanswered" } }, { "jeux-2": subscription }), "going");
    assert.equal(attendanceForEvent(next, [], [subscription]).get("alice").status, "going");
    assert.equal(attendanceForEvent(event, registrations, []).size, 0);
});

test("le détail regroupe chaque utilisateur par réponse, y compris les absents", () => {
    const event = { date: "2027-03-23" };
    const subscriptions = [{ id: "alice", name: "Alice", startDate: "2027-03-01", endDate: "" }];
    const registrations = [
        { id: "alice", name: "Alice", status: "maybe", subscriptionVersion: "" },
        { id: "bob", name: "Bob", status: "absent", subscriptionVersion: "" }
    ];
    assert.deepEqual([...attendanceForEvent(event, registrations, subscriptions)], [
        ["alice", { name: "Alice", status: "maybe" }],
        ["bob", { name: "Bob", status: "absent" }]
    ]);
});

test("les groupes du planning comptent et trient les participants dans chaque état", () => {
    const groups = attendanceGroups(new Map([
        ["zoe", { name: "Zoé", status: "going" }],
        ["alice", { name: "Alice", status: "going" }],
        ["bob", { name: "Bob", status: "absent" }]
    ]));
    assert.deepEqual(groups, [
        { label: "Participe", names: ["Alice", "Zoé"] },
        { label: "Peut-être", names: [] },
        { label: "Absents", names: ["Bob"] }
    ]);
});

test("seuls les marqueurs uniques activent une activité", () => {
    assert.equal(activityFromDescription("[TAG:jeux]"), "jeux");
    assert.equal(activityFromDescription("[12J-ACTIVITE:jeux]"), "jeux");
    assert.equal(activityFromDescription("[TAG:jeux] [12J-ACTIVITE:autre]"), null);
    assert.equal(withoutActivityMarker("bonjour [TAG:jeux]"), "bonjour");
});

test("les marqueurs proposés activent les inscriptions des jours correspondants", () => {
    const occurrences = expand(`BEGIN:VEVENT
UID:mardi
DTSTART;TZID=Europe/Paris:20270323T190000
DESCRIPTION:[TAG:mardi-soir]
SUMMARY:Mardi
END:VEVENT
BEGIN:VEVENT
UID:vendredi
DTSTART;TZID=Europe/Paris:20270326T190000
DESCRIPTION:[TAG:vendredi-soir]
SUMMARY:Vendredi
END:VEVENT
BEGIN:VEVENT
UID:dimanche
DTSTART;TZID=Europe/Paris:20270328T140000
DESCRIPTION:[TAG:dimanche-apem]
SUMMARY:Dimanche
END:VEVENT
BEGIN:VEVENT
UID:mercredi
DTSTART;TZID=Europe/Paris:20270324T190000
DESCRIPTION:[TAG:mardi-soir]
SUMMARY:Mercredi
END:VEVENT`);
    assert.deepEqual(occurrences.map((event) => event.recurringKey), [
        "mardi-soir-2", null, "vendredi-soir-5", "dimanche-apem-0"
    ]);
});

test("les événements passés sont exclus, sauf une journée entière encore en cours", () => {
    const now = new Date("2027-03-23T19:00:00Z");
    assert.equal(isUpcoming({ allDay: false, actualDate: new Date("2027-03-23T18:00:00Z") }, now), false);
    assert.equal(isUpcoming({ allDay: true, date: "2027-03-23" }, now), true);
});

test("l'expiration un mois après est bornée à la fin du mois suivant", () => {
    assert.equal(oneMonthAfter(new Date("2027-01-31T19:00:00Z")).toISOString(), "2027-02-28T19:00:00.000Z");
});

test("les vingt prochains événements peuvent être espacés de plusieurs années", () => {
    const text = `BEGIN:VCALENDAR\nVERSION:2.0\n${timezone}
BEGIN:VEVENT
UID:annuel
DTSTART;TZID=Europe/Paris:20270323T190000
RRULE:FREQ=YEARLY;COUNT=25
SUMMARY:Rencontre annuelle
END:VEVENT
END:VCALENDAR`;
    const result = upcomingOccurrences(ICAL, parseCalendar(ICAL, text), 20, new Date("2027-01-01T00:00:00Z"));
    assert.equal(result.events.length, 20);
    assert.equal(result.events[19].date, "2046-03-23");
    assert.equal(result.hasMore, true);
});
