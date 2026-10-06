import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {openApp} from "../src/start.tsx";
import type {Folder, Store, Summary} from "../src/store.ts";
import {CELL, click, FakeTerminal, type} from "./terminal.ts";

const summaries: Summary[] = Array.from(
	{length: 60},
	(_, i) => ({
		id: String(i),
		from: "Ada",
		subject: `Message ${i}`,
		date: new Date(Date.UTC(2026, 8, 29) - i * 3_600_000),
		seen: true,
	}),
);

const store: Store = {
	name: "long list",
	folders: async (): Promise<Folder[]> => [
		{name: "Inbox", path: "INBOX", role: "inbox"},
	],
	list: async () => summaries,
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

test("the list scrolls to keep the selection in view", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 10});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const list = () => document.querySelector(".list");
	const selected = () =>
		document.querySelector(".row.selected .subject").textContent;
	const first = () => document.querySelector(".row .subject").textContent;
	const inView = () => {
		const outer = list().getBoundingClientRect();
		const row = document.querySelector(".row.selected").getBoundingClientRect();
		return row.top >= outer.top && row.bottom <= outer.bottom;
	};
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => document.querySelectorAll(".row").length > 0);
		expect(document.querySelectorAll(".row").length).toBeLessThan(10);
		expect(list().getBoundingClientRect().height).toBeLessThan(
			10 * CELL.height,
		);
		await press("20j");
		expect(selected()).toBe("Message 20");
		await until(inView);
		expect(first()).not.toBe("Message 0");
		await press("\x1b[F");
		expect(selected()).toBe("Message 59");
		await until(inView);
		await press("\x1b[H");
		expect(selected()).toBe("Message 0");
		expect(first()).toBe("Message 0");
		await press("\x05");
		expect(first()).toBe("Message 1");
		expect(selected()).toBe("Message 1");
		await press("2\x05");
		expect(first()).toBe("Message 3");
		expect(selected()).toBe("Message 3");
		await press("j");
		expect(selected()).toBe("Message 4");
		await press("\x19");
		expect(first()).toBe("Message 2");
		expect(selected()).toBe("Message 4");
		await press("\x04");
		expect(selected()).toBe("Message 8");
		await press("\x15");
		expect(selected()).toBe("Message 4");
	} finally {
		terminal.send("q");
		await session.closed;
	}
});

test("clicking a row selects it and a double click opens it", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 10});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const selected = () =>
		document.querySelector(".row.selected .subject").textContent;
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => document.querySelectorAll(".row").length > 3);
		const row = () => document.querySelectorAll(".row")[3];
		await click(terminal, session.term, row());
		expect(selected()).toBe("Message 3");
		await click(
			terminal,
			session.term,
			document.querySelector(".titlebar .where"),
		);
		expect(document.querySelector(".side")).not.toBe(null);
		await click(
			terminal,
			session.term,
			document.querySelector(".titlebar .where"),
		);
		expect(document.querySelector(".side")).toBe(null);
		const rect = row().getBoundingClientRect();
		const at = `${Math.floor((rect.left + 1) / CELL.width) + 1 + 30};${
			Math.floor((rect.top + 1) / CELL.height) + 1
		}`;
		terminal.send(`\x1b[<0;${at}M\x1b[<0;${at}m\x1b[<0;${at}M`);
		await type(terminal, session.term, "");
		expect(session.term.window.getSelection()?.toString() ?? "").toBe("");
		terminal.send(`\x1b[<0;${at}m`);
		await until(() => document.querySelector(".pager"));
		await click(
			terminal,
			session.term,
			document.querySelector(".titlebar .where"),
		);
		await until(() => document.querySelector(".list"));
	} finally {
		terminal.send("q");
		await session.closed;
	}
});

test("half pages down and back up keep the selection in view", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 10});
	const reloading: Store = {
		...store,
		list: async () => summaries.map((summary) => ({...summary})),
	};
	const session = await openApp(reloading, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	try {
		for (let i = 0; i < 200 && !document.querySelector(".row"); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		const inView = () => {
			const list = document.querySelector(".list").getBoundingClientRect();
			const row = document.querySelector(".row.selected")
				.getBoundingClientRect();
			return row.top >= list.top && row.bottom <= list.bottom;
		};
		for (let i = 0; i < 6; i++) {
			await press("\x04");
			expect(inView()).toBe(true);
		}

		await press("R");
		await new Promise((resolve) => setTimeout(resolve, 50));
		for (let i = 0; i < 6; i++) {
			await press("\x15");
			expect(inView()).toBe(true);
		}

		expect(document.querySelector(".row.selected .subject").textContent)
			.toBe("Message 0");
	} finally {
		await session.term.dispose();
	}
});
