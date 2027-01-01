// A saved page's text in its own encoding (scripts/get.js decode): Latin-1 and windows-1251 pages were read as UTF-8,
// which lost their accented and Cyrillic letters, and right quotes failed (artiguism, 2026-12-30).
const assert = require("assert");
const { decode } = require("../scripts/get");
const page = (charset, body) => Buffer.concat([Buffer.from(`<html><head><meta http-equiv="Content-Type" content="text/html; charset=${charset}"></head><body>`), Buffer.from(body), Buffer.from("</body></html>")]);

assert.ok(decode(page("utf-8", "Promoverá la libertad")).includes("Promoverá la libertad"));
assert.ok(decode(page("iso-8859-1", Buffer.from("Promoverá la libertad", "latin1"))).includes("Promoverá la libertad"));
assert.ok(decode(page("windows-1251", [0xcc, 0xe8, 0xf0])).includes("Мир"));
// No charset named, or the wrong one: Western European.
assert.ok(decode(Buffer.from("<html><body>extensión</body></html>", "latin1")).includes("extensión"));
assert.ok(decode(page("utf-8", Buffer.from("extensión", "latin1"))).includes("extensión"));
// One bad byte in a page otherwise in UTF-8 leaves its letters as they are.
assert.ok(decode(page("utf-8", Buffer.concat([Buffer.from("é à ñ "), Buffer.from([0xe1])]))).includes("é à ñ"));
// A number that is no character is left out, not an error (sirikit, 2026-12-31).
assert.strictEqual(require("../scripts/lib").decodeEntities("a&#2013266080;b&#233;&#xFFFFFFF;c"), "abéc");
console.log("page text: 7 cases passed");
