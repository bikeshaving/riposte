import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {openApp} from "../src/start.tsx";
import type {Folder, Store} from "../src/store.ts";
import {CELL, FakeTerminal, type} from "./terminal.ts";

const config: Config = {
	from: "you@example.com",
	maildir: "",
	remote: false,
	smtp: null,
	imap: null,
	bindings: {mailbox: {}, message: {}},
};

interface Slow {
	store: Store;
	saves: string[];
	finish(): void;
}

function slowStore(fail = false): Slow {
	const saves: string[] = [];
	let finish = () => {};
	const store: Store = {
		name: "slow drafts",
		folders: async (): Promise<Folder[]> => [
			{name: "Inbox", path: "INBOX", role: "inbox"},
			{name: "Drafts", path: "Drafts", role: "drafts"},
		],
		list: async () => [],
		read: async () => new Uint8Array(),
		setSeen: async (id) => id,
		move: async () => null,
		save: (role) => new Promise((resolve, reject) => {
			finish = () => {
				if (fail) {
					reject(new Error("The server said no."));
				} else {
					saves.push(role);
					resolve(`draft-${saves.length}`);
				}
			};
		}),
		discard: async () => undefined,
		close: async () => undefined,
	};
	return {store, saves, finish: () => finish()};
}

async function open(
	store: Store,
): Promise<{
	terminal: FakeTerminal;
	session: Awaited<ReturnType<typeof openApp>>;
	document: any;
	until(check: () => unknown): Promise<void>;
	escape(): Promise<void>;
}> {
	const terminal = new FakeTerminal({cols: 60, rows: 12});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	const escape = async () => {
		terminal.send("\x1b");
		await new Promise((resolve) => setTimeout(resolve, 60));
		await press("");
	};
	await until(() => document.querySelector(".titlebar .where").textContent);
	await press("c");
	await until(() => document.querySelector(".compose"));
	await press("ada@example.com");
	return {terminal, session, document, until, escape};
}

test("Esc closes the composer at once and pressing it again saves only once", async () => {
	const {store, saves, finish} = slowStore();
	const {terminal, session, document, until, escape} = await open(store);
	try {
		await escape();
		expect(document.querySelector(".compose")).toBe(null);
		expect(document.querySelector(".notice").textContent).toBe(
			"Saving the draft…",
		);
		await escape();
		await escape();
		finish();
		await until(
			() => document.querySelector(".notice").textContent ===
				"Saved to Drafts.",
		);
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(saves).toEqual(["drafts"]);
	} finally {
		terminal.send("q");
		await session.closed;
	}
});

test("a draft that fails to save comes back in the composer", async () => {
	const {store, finish} = slowStore(true);
	const {terminal, session, document, until, escape} = await open(store);
	try {
		await escape();
		expect(document.querySelector(".compose")).toBe(null);
		finish();
		await until(() => document.querySelector(".compose"));
		expect(document.querySelector(".field input").value).toBe(
			"ada@example.com",
		);
		await until(() => document.querySelector(".prompt.notice"));
		expect(document.querySelector(".prompt.notice").textContent).toBe(
			"The server said no.",
		);
	} finally {
		terminal.send("\x03");
		await new Promise((resolve) => setTimeout(resolve, 50));
		await session.term.dispose();
	}
});
