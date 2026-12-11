import {expect, test} from "@b9g/libuild/test";

import {
	ACTIONS,
	bindingsFor,
	clashes,
	type Command,
	DEFAULT_BINDINGS,
	FOLDER_BINDINGS,
	HELP_KEYS,
	helpGroups,
	KEY_CONTEXTS,
	keyName,
	type KeyOverrides,
	KeyReader,
	keysFor,
	MAILBOX_BINDINGS,
	PAGER_BINDINGS,
	setKeys,
	showKey,
} from "../src/keys.tsx";
import {Settings} from "../src/settings.tsx";

test("every default key's action is listed, so the settings page shows it", () => {
	for (const {context} of KEY_CONTEXTS) {
		const listed = new Set(
			ACTIONS[context].flatMap((group) => group.actions.map((a) => a.name)),
		);
		for (const name of Object.values(DEFAULT_BINDINGS[context])) {
			expect([context, listed.has(name)]).toEqual([context, true]);
		}
	}
});

test("a change replaces an action's keys, and matching the default drops it", () => {
	let overrides = setKeys({}, "mailbox", "archive", ["y"]);
	expect(keysFor("mailbox", "archive", overrides)).toEqual(["y"]);
	expect(bindingsFor("mailbox", overrides).a).toBe(undefined);
	expect(bindingsFor("mailbox", overrides).y).toBe("archive");
	expect(bindingsFor("reader", overrides).a).toBe("archive");
	overrides = setKeys(overrides, "mailbox", "archive", ["a", "e"]);
	expect(overrides).toEqual({});
});

test("a key clashes with the same key and with keys it starts or ends", () => {
	expect(clashes("mailbox", {}, "a", "reply-all")).toEqual([
		{action: "archive", key: "a", same: true},
	]);
	const g = clashes("mailbox", {}, "g", "archive").map((c) => c.key);
	expect(g).toContain("gg");
	expect(g).toContain("gi");
	expect(clashes("mailbox", {}, "jj", "archive")).toEqual([
		{action: "down", key: "j", same: false},
	]);
	expect(clashes("mailbox", {}, "R", "reply-all")).toEqual([]);
});

test("keys are shown as people write them", () => {
	expect(showKey("<C-r>")).toBe("Ctrl+R");
	expect(showKey("<CR>")).toBe("Enter");
	expect(showKey("gh")).toBe("gh");
	expect(showKey("<PageDown>")).toBe("PageDown");
	expect(showKey("<lt>")).toBe("<");
});

test("the help screen shows the keys as changed, two at most", () => {
	const overrides = setKeys({}, "mailbox", "archive", ["y"]);
	const groups = KEY_CONTEXTS.flatMap(({context}) =>
		helpGroups(context, context === "mailbox" ? overrides : {}),
	);
	const entries = groups.flatMap((group) => group.entries);
	expect(entries.find((e) => e.label === "archive")).toEqual({
		keys: ["y"],
		label: "archive",
	});
	expect(entries.find((e) => e.label === "open")?.keys).toEqual(["l", "Right"]);
	for (const entry of entries) {
		expect(entry.keys.length).toBeLessThanOrEqual(2);
		expect(entry.keys.join(" ").length).toBeLessThanOrEqual(HELP_KEYS);
		expect(entry.label.length).toBeLessThanOrEqual(22);
	}
});

interface Harness {
	settings: Settings;
	state: {
		overrides: KeyOverrides;
		closed: boolean;
		plain: boolean;
		allowed: string[];
		accounts: string[];
		open: string;
		adding: boolean;
	};
	select(context: string, action: string): void;
	bind(...keys: string[]): void;
}

function settingsWith(overrides: KeyOverrides = {}): Harness {
	const state = {
		overrides,
		closed: false,
		plain: false,
		allowed: ["a@x.org"],
		accounts: ["home", "work"],
		open: "home",
		adding: false,
	};
	const settings = new Settings({
		overrides: () => state.overrides,
		setOverrides: (next) => state.overrides = next,
		plain: () => state.plain,
		togglePlain: () => state.plain = !state.plain,
		allowed: () => state.allowed,
		disallow: (address) =>
			state.allowed = state.allowed.filter((a) => a !== address),
		accounts: () =>
			state.accounts.map((id) => ({id, label: id, current: id === state.open})),
		switchAccount: (id) => state.open = id,
		addAccount: () => state.adding = true,
		removeAccount: (id) =>
			state.accounts = state.accounts.filter((a) => a !== id),
		update: () => {},
		close: () => state.closed = true,
	});
	const select = (context: string, action: string) => {
		settings.cursor = settings.rows().findIndex((row) =>
			row.kind === "key" && row.context === context && row.action === action,
		);
	};
	const bind = (...keys: string[]) => {
		settings.feed("<CR>");
		for (const key of keys) {
			settings.feed(key);
		}

		settings.finishCapture();
	};
	return {settings, state, select, bind};
}

test("a new key is pressed, not typed, and a clash can be swapped", () => {
	const {settings, state, select, bind} = settingsWith();
	select("mailbox", "reply-all");
	bind("a");
	expect(settings.choice?.found).toEqual([
		{action: "archive", key: "a", same: true},
	]);
	settings.feed("s");
	expect(keysFor("mailbox", "reply-all", state.overrides)).toEqual(["a"]);
	expect(keysFor("mailbox", "archive", state.overrides)).toEqual(["R", "e"]);
});

test("taking a key from another action leaves it the rest of its keys", () => {
	const {settings, state, select, bind} = settingsWith();
	select("mailbox", "forward");
	settings.feed("l");
	bind("e");
	settings.feed("r");
	expect(keysFor("mailbox", "forward", state.overrides)).toEqual(["f", "e"]);
	expect(keysFor("mailbox", "archive", state.overrides)).toEqual(["a"]);
});

test("a sequence is captured whole, and a clash with its start can be cancelled", () => {
	const {settings, state, select, bind} = settingsWith();
	select("mailbox", "archive");
	bind("z", "a");
	expect(keysFor("mailbox", "archive", state.overrides)).toEqual(["za", "e"]);
	bind("g");
	expect(settings.choice?.found.length).toBeGreaterThan(1);
	expect(settings.status().text).toContain("clashes with");
	settings.feed("<Esc>");
	expect(settings.choice).toBe(null);
	expect(keysFor("mailbox", "archive", state.overrides)).toEqual(["za", "e"]);
});

test("Escape, numbers and quitting keys can't be bound", () => {
	const {settings, state, select} = settingsWith();
	select("mailbox", "archive");
	for (const key of ["<Esc>", "5", "<C-q>"]) {
		settings.feed("<CR>");
		settings.feed(key);
		expect(settings.capture).toBe(null);
	}

	expect(state.overrides).toEqual({});
	expect(state.closed).toBe(false);
});

test("the command line keeps a key, and r and R restore the defaults", () => {
	const {settings, state, select, bind} = settingsWith();
	select("mailbox", "command");
	settings.feed("x");
	expect(settings.message).toContain("needs a key");
	expect(keysFor("mailbox", "command", state.overrides)).toEqual([":"]);
	select("mailbox", "undo");
	bind("U");
	settings.feed("r");
	expect(keysFor("mailbox", "undo", state.overrides)).toEqual(["U"]);
	expect(keysFor("mailbox", "unread", state.overrides)).toEqual([]);
	settings.feed("r");
	expect(keysFor("mailbox", "undo", state.overrides)).toEqual(["u"]);
	select("mailbox", "archive");
	settings.feed("x");
	settings.feed("R");
	expect(state.overrides).not.toEqual({});
	settings.feed("R");
	expect(state.overrides).toEqual({});
});

test("the reading section toggles plain text and forgets allowed senders", () => {
	const {settings, state} = settingsWith();
	settings.feed("<Tab>");
	settings.feed("<CR>");
	expect(state.plain).toBe(true);
	settings.feed("j");
	settings.feed("x");
	expect(state.allowed).toEqual([]);
	settings.feed("<Esc>");
	expect(state.closed).toBe(true);
});

test("the accounts section opens, adds and removes accounts, keeping the last one", () => {
	const {settings, state} = settingsWith();
	settings.feed("3");
	expect(settings.current()).toEqual({
		kind: "account",
		id: "home",
		label: "home",
		current: true,
		n: 1,
	});
	settings.feed("j");
	settings.feed("<CR>");
	expect(state.open).toBe("work");
	settings.feed("x");
	expect(state.accounts).toEqual(["home", "work"]);
	expect(settings.message).toContain("again removes work");
	settings.feed("x");
	expect(state.accounts).toEqual(["home"]);
	settings.feed("k");
	settings.feed("x");
	expect(settings.message).toContain("last account stays");
	settings.feed("j");
	settings.feed("<CR>");
	expect(state.adding).toBe(true);
});

test("Ctrl+W moves between the sections and their settings", () => {
	const {settings, state} = settingsWith();
	settings.feed("<C-w>");
	expect(settings.onNav).toBe(true);
	settings.feed("j");
	expect(settings.section).toBe(1);
	settings.feed("j");
	settings.feed("j");
	expect(settings.section).toBe(2);
	settings.feed("<C-w>");
	expect(settings.onNav).toBe(false);
	expect(settings.current()?.kind).toBe("account");
	settings.feed("<C-w>");
	settings.feed("k");
	settings.feed("<CR>");
	expect(settings.onNav).toBe(false);
	expect(settings.current()?.kind).toBe("plain");
	settings.feed("<C-w>");
	settings.feed("<Esc>");
	expect(state.closed).toBe(true);
});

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
