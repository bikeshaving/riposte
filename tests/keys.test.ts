import {expect, test} from "@b9g/libuild/test";

import {type Command, keyName, KeyReader, PAGER_BINDINGS} from "../src/keys.ts";

function feed(reader: KeyReader, keys: string[]): Array<Command | null> {
	return keys.map((key) => reader.feed(key));
}

test("single keys run their command", () => {
	const reader = new KeyReader(PAGER_BINDINGS);
	expect(reader.feed("j")).toEqual({name: "down", count: null});
	expect(reader.feed("<C-d>")).toEqual({name: "half-down", count: null});
});

test("counts prefix a command", () => {
	const reader = new KeyReader(PAGER_BINDINGS);
	expect(feed(reader, ["1", "2", "j"])).toEqual([
		null,
		null,
		{name: "down", count: 12},
	]);
	expect(reader.buffer).toBe("");
});

test("a sequence waits for its next key", () => {
	const reader = new KeyReader(PAGER_BINDINGS);
	expect(reader.feed("g")).toBe(null);
	expect(reader.buffer).toBe("g");
	expect(reader.feed("g")).toEqual({name: "top", count: null});
	expect(feed(reader, ["5", "g", "g"])[2]).toEqual({name: "top", count: 5});
});

test("an unbound sequence is dropped", () => {
	const reader = new KeyReader(PAGER_BINDINGS);
	expect(feed(reader, ["3", "g", "x"])).toEqual([null, null, null]);
	expect(reader.buffer).toBe("");
	expect(reader.feed("j")).toEqual({name: "down", count: null});
});

test("escape cancels a pending count", () => {
	const reader = new KeyReader(PAGER_BINDINGS);
	feed(reader, ["4", "<Esc>"]);
	expect(reader.feed("j")).toEqual({name: "down", count: null});
});

test("zero is a key unless a count has started", () => {
	const reader = new KeyReader({...PAGER_BINDINGS, 0: "left"});
	expect(reader.feed("0")).toEqual({name: "left", count: null});
	expect(feed(reader, ["1", "0", "j"])[2]).toEqual({name: "down", count: 10});
});

test("user bindings replace and add keys", () => {
	const reader = new KeyReader({...PAGER_BINDINGS, j: "up", "<C-n>": "down"});
	expect(reader.feed("j")).toEqual({name: "up", count: null});
	expect(reader.feed("<C-n>")).toEqual({name: "down", count: null});
});

test("keyboard events are named in Vim notation", () => {
	expect(keyName({key: "j"})).toBe("j");
	expect(keyName({key: "d", ctrlKey: true})).toBe("<C-d>");
	expect(keyName({key: "ArrowDown"})).toBe("<Down>");
	expect(keyName({key: " "})).toBe("<Space>");
	expect(keyName({key: "G"})).toBe("G");
	expect(keyName({key: "x", altKey: true})).toBe("<M-x>");
});
