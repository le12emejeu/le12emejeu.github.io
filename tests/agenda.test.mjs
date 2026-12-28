import assert from "node:assert/strict";
import test from "node:test";
import ICAL from "ical.js";
import {
    attendanceGroups, formatEventTitle, formatOccurrence, formatPlanningOccurrence,
    isUpcoming, occurrencesBetween, parseCalendar, withoutActivityMarker, upcomingOccurrences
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

test("les marqueurs d'activité sont masqués dans les descriptions", () => {
    assert.equal(withoutActivityMarker("bonjour [TAG:jeux]"), "bonjour");
});

test("les événements passés sont exclus, sauf une journée entière encore en cours", () => {
    const now = new Date("2027-03-23T19:00:00Z");
    assert.equal(isUpcoming({ allDay: false, actualDate: new Date("2027-03-23T18:00:00Z") }, now), false);
    assert.equal(isUpcoming({ allDay: true, date: "2027-03-23" }, now), true);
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
