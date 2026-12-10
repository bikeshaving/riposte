import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {type Config, readState} from "../src/config.ts";
import {CAPTURE_WAIT} from "../src/settings.tsx";
import {openApp} from "../src/start.tsx";
import type {Folder, Store} from "../src/store.ts";
import {CELL, FakeTerminal, type} from "./terminal.ts";

/** The keys the help screen shows for an action, by its label. */
function helpEntry(document: any, label: string): string | undefined {
	const entry = [...document.querySelectorAll(".help-entry")].find(
		(el: any) => el.querySelector(".help-label").textContent === label,
	) as any;
	return entry ? entry.querySelector(".help-keys").textContent : undefined;
}

const store: Store = {
	name: "settings",
	folders: async (): Promise<Folder[]> =>
		["Inbox", "Sent"].map((name) => ({name, path: name})),
	list: async () => [],
	read: async () => new Uint8Array(),
	setSeen: async (id) => id,
	move: async () => null,
	save: async () => null,
	discard: async () => undefined,
	close: async () => undefined,
};

test(":settings changes a key, and the list and help use it at once", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-settings-"));
	const config: Config = {
		from: "you@example.com",
		smtp: null,
		imap: null,
		statePath: join(root, "riposte.db"),
	};
	const terminal = new FakeTerminal({cols: 100, rows: 20});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const text = (selector: string) =>
		document.querySelector(selector)?.textContent ?? "";
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => text(".titlebar .where") === "Inbox");
		await press(":settings\r");
		await until(() => document.querySelector(".settings"));
		expect(text(".titlebar .where")).toBe("Settings");
		expect(text(".setting.cursor .label")).toBe("down");
		// Past the 14 moving keys to "Going to a folder": inbox.
		for (let i = 0; i < 14; i++) {
			await press("j");
		}

		expect(text(".setting.cursor .label")).toBe("inbox");
		await press("\r");
		expect(text(".settings-status")).toContain("Press a key");
		await press("I");
		await new Promise((resolve) => setTimeout(resolve, CAPTURE_WAIT + 50));
		await press("");
		expect(text(".settings-status")).toContain("is mark read");
		await press("r");
		expect(text(".setting.cursor")).toContain("changed");
		await press("\x1b");
		await until(() => !document.querySelector(".settings"));
		expect(text(".titlebar .where")).toBe("Inbox");
		await press("gt");
		await until(() => text(".titlebar .where") === "Sent");
		await press("I");
		await until(() => text(".titlebar .where") === "Inbox");
		await press("?");
		expect(helpEntry(document, "inbox")).toBe("I");
		expect(helpEntry(document, "mark read")).toBe(undefined);
		await press("?");
		const saved = await readState(config.statePath!);
		expect(saved.keys).toEqual({mailbox: {"go-inbox": ["I"], read: []}});
	} finally {
		terminal.send("\x11");
		await session.closed;
	}
});

test("g2 and :account switch accounts, closing the one left", async () => {
	const home = {
		from: "Ada <ada@home.example>",
		imap: {host: "imap.home.example", user: "ada@home.example"},
		smtp: {host: "smtp.home.example", port: 465, secure: true},
	};
	const work = {
		from: "Ada <ada@work.example>",
		imap: {host: "imap.work.example", user: "ada@work.example"},
		smtp: {host: "smtp.work.example", port: 465, secure: true},
	};
	const closed: string[] = [];
	const storeFor = (name: string): Store => ({
		...store,
		name,
		folders: async () => [{name: `${name} Inbox`, path: "INBOX"}],
		close: async () => {
			closed.push(name);
		},
	});
	const config: Config = {...home, accounts: [home, work], statePath: null};
	const terminal = new FakeTerminal({cols: 100, rows: 20});
	const session = await openApp(storeFor("home"), config, {
		transport: terminal.transport,
		cellSize: CELL,
		createStore: (account) =>
			storeFor(account.imap.user.split("@")[1].split(".")[0]),
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const text = (selector: string) =>
		document.querySelector(selector)?.textContent ?? "";
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => text(".titlebar .where") === "home Inbox");
		expect(text(".titlebar .account")).toBe("ada@home.example");
		await press("?");
		expect(helpEntry(document, "go to each account")).toBe("g1 g2");
		await press("?");
		await press("g2");
		await until(() => text(".titlebar .where") === "work Inbox");
		expect(text(".titlebar .account")).toBe("ada@work.example");
		expect(closed).toEqual(["home"]);
		await press("g3");
		await until(() => text(".list-status").includes("There's no account 3."));
		await press(":account home\r");
		await until(() => text(".titlebar .where") === "home Inbox");
		expect(closed).toEqual(["home", "work"]);
		await press(":account add\r");
		await until(() =>
			text(".onboarding .title") === "riposte · add an account",
		);
		expect(text(".onboarding .status")).toContain("back to your mail");
		await press("\x1b");
		await until(() => text(".titlebar .where") === "home Inbox");
		await press(":account\r");
		await until(() =>
			text(".setting.cursor .label").includes("ada@home.example"),
		);
		expect(text(".settings-pane")).toContain("open now");
	} finally {
		terminal.send("\x11");
		await session.closed;
	}
});
