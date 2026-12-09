import {expect, test} from "@b9g/libuild/test";

import {
	type Command,
	FOLDER_BINDINGS,
	keyName,
	KeyReader,
	MAILBOX_BINDINGS,
	PAGER_BINDINGS,
} from "../src/keys.ts";

function feed(reader: KeyReader, keys: string[]): Array<Command | null> {
	return keys.map((key) => reader.feed(key));
}

test("single keys run their command", () => {
	const reader = new KeyReader(PAGER_BINDINGS);
	expect(reader.feed("j")).toEqual({name: "down", count: null});
	expect(reader.feed("n")).toEqual({name: "next-conversation", count: null});
	expect(reader.feed("J")).toEqual({name: "next-message", count: null});
	expect(reader.feed("l")).toBe(null);
	expect(reader.feed("h")).toEqual({name: "quit", count: null});
	expect(reader.feed("#")).toEqual({name: "delete", count: null});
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
	const reader = new KeyReader({gi: "go-inbox", gt: "go-sent"});
	expect(reader.feed("g")).toBe(null);
	expect(reader.buffer).toBe("g");
	expect(reader.feed("i")).toEqual({name: "go-inbox", count: null});
	expect(feed(reader, ["2", "g", "t"])[2]).toEqual({name: "go-sent", count: 2});
});

test("g goes to a folder, in the list and among the folders", () => {
	const list = new KeyReader(MAILBOX_BINDINGS);
	expect(feed(list, ["g", "i", "g", "g", "G", "g", "/"])).toEqual([
		null,
		{name: "go-inbox", count: null},
		null,
		{name: "top", count: null},
		{name: "bottom", count: null},
		null,
		{name: "go-folder", count: null},
	]);
	const folders = new KeyReader(FOLDER_BINDINGS);
	expect(feed(folders, ["i", "g", "!", "/"])).toEqual([
		{name: "go-inbox", count: null},
		null,
		{name: "go-junk", count: null},
		{name: "go-folder", count: null},
	]);
});

test("the mailbox and reader share reply, archive and undo keys", () => {
	for (const bindings of [MAILBOX_BINDINGS, PAGER_BINDINGS]) {
		const reader = new KeyReader(bindings);
		expect(feed(reader, ["r", "R", "a", "e", "u", "<C-r>"])).toEqual([
			{name: "reply", count: null},
			{name: "reply-all", count: null},
			{name: "archive", count: null},
			{name: "archive", count: null},
			{name: "undo", count: null},
			{name: "refresh", count: null},
		]);
	}

	expect(new KeyReader(MAILBOX_BINDINGS).feed("q")).toEqual({
		name: "quit",
		count: null,
	});
});

test("an unbound sequence is dropped", () => {
	const reader = new KeyReader({gi: "go-inbox", j: "down"});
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
