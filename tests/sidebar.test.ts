import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {openApp} from "../src/start.tsx";
import type {Folder, Store} from "../src/store.ts";
import {CELL, click, FakeTerminal, type} from "./terminal.ts";

const NAMES = [
	"Inbox",
	"Drafts",
	"Sent",
	"All Mail",
	"Spam",
	"Trash",
	"Important",
	"Notes",
	"Starred",
	"Receipts",
	"Travel",
	"Family",
];

const store: Store = {
	name: "many folders",
	folders: async (): Promise<Folder[]> =>
		NAMES.map((name) => ({name, path: name})),
	list: async () => [],
	read: async () => new Uint8Array(),
	setSeen: async (id) => id,
	move: async () => null,
	save: async () => null,
	discard: async () => undefined,
	close: async () => undefined,
};

const config: Config = {from: "you@example.com", smtp: null, imap: null};

test("h moves to the folders, j picks one, and l goes back to the list", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 8});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const current = () => document.querySelector(".titlebar .where").textContent;
	const highlighted = () => document.querySelector(".side .cursor");
	const inView = () => {
		const side = document.querySelector(".side").getBoundingClientRect();
		const item = document
			.querySelector(".side .cursor")
			.getBoundingClientRect();
		return item.top >= side.top && item.bottom <= side.bottom;
	};
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => current() === "Inbox");
		expect(highlighted()).toBe(null);
		await press("h");
		expect(document.querySelectorAll(".side .item").length).toBe(12);
		expect(highlighted().textContent).toBe("Inbox");
		await press("8j");
		expect(highlighted().textContent).toBe("Starred");
		await until(inView);
		await until(() => current() === "Starred");
		await press("l");
		expect(highlighted()).toBe(null);
		await press("h");
		await press("k");
		await press("\r");
		await until(() => current() === "Notes");
		expect(highlighted()).toBe(null);
		await press("h");
		const travel = [...document.querySelectorAll(".side .item")].find(
			(item: any) => item.textContent.includes("Travel"),
		);
		travel.scrollIntoView({block: "nearest"});
		await press("");
		await click(terminal, session.term, travel);
		await until(() => current() === "Travel");
		expect(highlighted()).toBe(null);
		await press("gs");
		await until(() => current() === "Starred");
		expect(highlighted()).toBe(null);
		await press("g/Trav\r");
		await until(() => current() === "Travel");
		expect(highlighted()).toBe(null);
	} finally {
		terminal.send("\x11");
		await session.closed;
	}
});

test("a slow folder that finishes late does not replace the folder you moved to", async () => {
	let finishSlow = () => {};
	const summary = (folder: string) => ({
		id: folder,
		from: "Ada",
		subject: `In ${folder}`,
		date: new Date(0),
		seen: true,
	});
	const racy: Store = {
		...store,
		folders: async () =>
			["Inbox", "Slow", "Fast"].map((name) => ({name, path: name})),
		list: (folder) => {
			if (folder.path !== "Slow") {
				return Promise.resolve([summary(folder.path)]);
			}

			return new Promise((resolve) => {
				finishSlow = () => resolve([summary("Slow")]);
			});
		},
	};
	const terminal = new FakeTerminal({cols: 60, rows: 8});
	const session = await openApp(racy, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const subjects = () =>
		[...document.querySelectorAll(".list .row")].map((row: any) =>
			row.textContent);
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => subjects().some((row) => row.includes("In Inbox")));
		await press("h");
		await press("j");
		await press("\r");
		await until(() => document.querySelector(".list .empty"));
		expect(document.querySelector(".list .empty").textContent).toBe("Loading…");
		expect(subjects()).toEqual([]);
		await press("h");
		await press("j");
		await press("\r");
		await until(() => subjects().some((row) => row.includes("In Fast")));
		finishSlow();
		await new Promise((resolve) => setTimeout(resolve, 50));
		await press("");
		expect(subjects().length).toBe(1);
		expect(subjects()[0]).toContain("In Fast");
		expect(document.querySelector(".titlebar .count").textContent).toBe(
			"0 unread",
		);
	} finally {
		terminal.send("\x11");
		await session.closed;
	}
});

test("g ! goes to Spam, and the folders show ! beside it", async () => {
	const withSpam: Store = {
		...store,
		folders: async () => [
			{name: "Inbox", path: "INBOX", role: "inbox"},
			{name: "Spam", path: "[Gmail]/Spam", role: "junk"},
		],
	};
	const terminal = new FakeTerminal({cols: 60, rows: 8});
	const session = await openApp(withSpam, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const current = () => document.querySelector(".titlebar .where").textContent;
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => current() === "Inbox");
		await press("g");
		const keys = [...document.querySelectorAll(".side .item kbd")].map(
			(kbd: any) => kbd.textContent,
		);
		expect(keys).toEqual(["i", "!"]);
		await press("!");
		await until(() => current() === "Spam");
		expect(document.querySelector(".side")).toBe(null);
	} finally {
		terminal.send("\x11");
		await session.closed;
	}
});

test("Ctrl+N lays the folders over the list without moving it", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 8});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	try {
		for (let i = 0; i < 200 && !document.querySelector(".list"); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		const before = document.querySelector(".list").getBoundingClientRect();
		await press("\x0e");
		expect(document.querySelector(".side")).not.toBe(null);
		const after = document.querySelector(".list").getBoundingClientRect();
		expect(after.left).toBe(before.left);
		expect(after.width).toBe(before.width);
		await press("\x0e");
		expect(document.querySelector(".side")).toBe(null);
	} finally {
		terminal.send("\x11");
		await session.closed;
	}
});

test("folders laid over the list leave its status line and a draft whole", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 24});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const screen = () =>
		session.term.renderANSI().replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
			.split("\n");
	try {
		for (let i = 0; i < 200 && !document.querySelector(".list"); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		await press("c");
		expect(document.querySelector(".view > .dock")).not.toBe(null);
		await press("\x17");
		await press("\x0e");
		expect(document.querySelector(".side")).not.toBe(null);
		const lines = screen();
		const row = (selector: string) =>
			lines[document.querySelector(selector).getBoundingClientRect().top /
				CELL.height];
		expect(row(".list-status")).not.toContain("│");
		expect(lines.some((line) => line.startsWith(" From:"))).toBe(true);
	} finally {
		terminal.send("\x11");
		await session.closed;
	}
});

test("a wide terminal keeps the folders beside the list", async () => {
	const terminal = new FakeTerminal({cols: 130, rows: 8});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const current = () => document.querySelector(".titlebar .where").textContent;
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => current() === "Inbox");
		const side = () => document.querySelector(".side.docked");
		expect(side()).not.toBe(null);
		expect(document.querySelector(".side .cursor")).toBe(null);
		const list = document.querySelector(".list").getBoundingClientRect();
		expect(list.left).toBeGreaterThanOrEqual(
			side().getBoundingClientRect().right,
		);
		await press("hj");
		expect(document.querySelector(".side .cursor").textContent).toBe("Drafts");
		await press("l");
		expect(side()).not.toBe(null);
		expect(document.querySelector(".side .cursor")).toBe(null);
		await until(() => current() === "Drafts");
		await press("\x17");
		expect(document.querySelector(".side .cursor").textContent).toBe("Drafts");
		await press("\x17");
		expect(document.querySelector(".side .cursor")).toBe(null);
		await press("\x0e");
		expect(document.querySelector(".side")).toBe(null);
		await press("h");
		expect(document.querySelector(".side.docked")).toBe(null);
		expect(document.querySelector(".side .cursor").textContent).toBe("Drafts");
		await press("\x0e");
		expect(side()).not.toBe(null);
		expect(document.querySelector(".side .cursor").textContent).toBe("Drafts");
		await press("l");
		expect(side()).not.toBe(null);
	} finally {
		terminal.send("\x11");
		await session.closed;
	}
});
