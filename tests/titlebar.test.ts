import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {openApp} from "../src/start.tsx";
import type {Folder, Store} from "../src/store.ts";
import {CELL, FakeTerminal, type} from "./terminal.ts";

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

const config: Config = {
	from: "you@example.com",
	maildir: "",
	remote: false,
	smtp: null,
	imap: null,
	bindings: {mailbox: {}, message: {}},
};

test("the title bar scrolls to show the current folder", async () => {
	const terminal = new FakeTerminal({cols: 50, rows: 10});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const shown = () => {
		const strip = document.querySelector(".titlebar .folders");
		const current = strip.querySelector(".current");
		const outer = strip.getBoundingClientRect();
		const inner = current.getBoundingClientRect();
		return {
			name: current.textContent,
			visible: inner.left >= outer.left && inner.right <= outer.right,
		};
	};
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => document.querySelector(".titlebar .current"));
		expect(document.querySelector(".titlebar").getBoundingClientRect().height)
			.toBe(CELL.height);
		await press("h");
		await until(() => shown().name === "Family");
		await until(() => shown().visible);
		await press("l");
		await until(() => shown().name === "Inbox");
		await until(() => shown().visible);
	} finally {
		terminal.send("q");
		await session.closed;
	}
});
