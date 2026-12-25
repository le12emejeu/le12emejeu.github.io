import assert from "node:assert/strict";
import test from "node:test";
import { validateActivityMarkers } from "../scripts/validate-agenda.mjs";

test("un marqueur replié est accepté et les marqueurs ambigus sont refusés", () => {
    assert.doesNotThrow(() => validateActivityMarkers("BEGIN:VEVENT\r\nDESCRIPTION:[TA\r\n G:mardi-soir]\r\nEND:VEVENT"));
    assert.doesNotThrow(() => validateActivityMarkers("BEGIN:VEVENT\nDESCRIPTION:[12J-ACTIVITE:jeux]\nEND:VEVENT"));
    assert.throws(() => validateActivityMarkers("BEGIN:VEVENT\nDESCRIPTION:[TAG:Jeux]\nEND:VEVENT"));
    assert.throws(() => validateActivityMarkers("BEGIN:VEVENT\nDESCRIPTION:[TAG:a] [TAG:b]\nEND:VEVENT"));
    assert.throws(() => validateActivityMarkers("BEGIN:VEVENT\nDESCRIPTION:[TAG:a] [12J-ACTIVITE:b]\nEND:VEVENT"));
});
