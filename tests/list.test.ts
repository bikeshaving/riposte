import {expect, test} from "@b9g/libuild/test";

import {formatDate} from "../src/app.tsx";
import type {Config} from "../src/config.ts";
import {openApp} from "../src/start.tsx";
import type {Folder, Store, Summary} from "../src/store.ts";
import {CELL, click, FakeTerminal, type} from "./terminal.ts";

const noon = new Date();
noon.setHours(12, 0, 0, 0);
const summaries: Summary[] = Array.from(
	{length: 60},
	(_, i) => ({
		id: String(i),
		from: "Ada",
		subject: `Message ${i}`,
		date: new Date(noon.getTime() - i * 60_000),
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

const config: Config = {from: "you@example.com", smtp: null, imap: null};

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
		await until(() => document.querySelectorAll(".row").length === 60);
		expect(list().getBoundingClientRect().height).toBeLessThan(
			10 * CELL.height,
		);
		await press("20j");
		expect(selected()).toBe("Message 20");
		await until(inView);
		expect(list().scrollTop).toBeGreaterThan(0);
		await press("\x1b[F");
		expect(selected()).toBe("Message 59");
		await until(inView);
		await press("\x1b[H");
		expect(selected()).toBe("Message 0");
		await until(() => list().scrollTop === 0);
		await press("\x05");
		expect(list().scrollTop).toBe(CELL.height);
		expect(selected()).toBe("Message 1");
		await press("2\x05");
		expect(list().scrollTop).toBe(3 * CELL.height);
		expect(selected()).toBe("Message 3");
		await press("j");
		expect(selected()).toBe("Message 4");
		await press("\x19");
		expect(list().scrollTop).toBe(2 * CELL.height);
		expect(selected()).toBe("Message 4");
		await press("\x04");
		expect(selected()).toBe("Message 8");
		await press("\x15");
		expect(selected()).toBe("Message 4");
	} finally {
		terminal.send("\x11");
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
		await until(() => document.querySelectorAll(".row").length === 60);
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
		terminal.send("\x11");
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

		await press("\x12");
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

test("a reload that finishes late keeps moves made while it loaded", async () => {
	let release = () => {};
	let slow = false;
	const delayed: Store = {
		...store,
		list: async () => {
			if (slow) {
				await new Promise<void>((resolve) => release = resolve);
			}

			return summaries.map((summary) => ({...summary}));
		},
	};
	const terminal = new FakeTerminal({cols: 60, rows: 10});
	const session = await openApp(delayed, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const selected = () =>
		document.querySelector(".row.selected .subject").textContent;
	try {
		for (let i = 0; i < 200 && !document.querySelector(".row"); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		slow = true;
		await press("\x12");
		await press("5j");
		release();
		await new Promise((resolve) => setTimeout(resolve, 50));
		await press("");
		expect(selected()).toBe("Message 5");
	} finally {
		await session.term.dispose();
	}
});

test("coming back from a message leaves the list where it was", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 10});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const first = () => {
		const list = document.querySelector(".list").getBoundingClientRect();
		const rows = [...document.querySelectorAll(".row")];
		return rows.find((row: any) =>
			row.getBoundingClientRect().top >= list.top,
		).querySelector(".subject").textContent;
	};
	try {
		for (let i = 0; i < 200 && !document.querySelector(".row"); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		await press("20jkkk");
		const before = first();
		expect(before).not.toBe("Message 0");
		await press("\r");
		for (let i = 0; i < 200 && !document.querySelector(".pager"); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		await press("h");
		await press("");
		expect(first()).toBe(before);
	} finally {
		await session.term.dispose();
	}
});

test("a line names each day, and the selection keeps clear of it", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 10});
	const today = new Date();
	today.setHours(12, 0, 0, 0);
	const day = 86_400_000;
	const dated: Store = {
		...store,
		list: async () =>
			Array.from(
				{length: 12},
				(_, i) => ({
					id: String(i),
					from: "Ada",
					subject: `Message ${i}`,
					date: new Date(
						today.getTime() - Math.floor(i / 4) * day - i * 60_000,
					),
					seen: true,
				}),
			),
	};
	const session = await openApp(dated, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const list = () => document.querySelector(".list");
	const selected = () =>
		document.querySelector(".row.selected .subject").textContent;
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => document.querySelectorAll(".row").length === 12);
		const days = Array.from(
			document.querySelectorAll(".list > .day"),
			(element: any) => element.querySelector(".label").textContent.trim(),
		);
		expect(days[0]).toBe("── Yesterday");
		expect(days.length).toBe(2);
		const rows = document.querySelectorAll(".list > .row");
		const top = (element: any) =>
			Math.round(element.getBoundingClientRect().top / CELL.height);
		expect(top(rows[4]) - top(rows[3])).toBe(2);
		expect(top(rows[8]) - top(rows[7])).toBe(2);

		await click(terminal, session.term, rows[5]);
		expect(selected()).toBe("Message 5");
		await press("\x1b[H");
		await until(() => list().scrollTop === 0);
		await press("\x1b[F");
		expect(selected()).toBe("Message 11");
		await until(() => {
			const outer = list().getBoundingClientRect();
			const row = document.querySelector(".row.selected")
				.getBoundingClientRect();
			return row.bottom <= outer.bottom && row.top >= outer.top;
		});
		await press("\x1b[H");
		await until(() => list().scrollTop === 0);
		await press("8j");
		expect(selected()).toBe("Message 8");
		await press("\x1b[H");
		expect(selected()).toBe("Message 0");
		await press("4j");
		expect(selected()).toBe("Message 4");
		const label = document.querySelectorAll(".list > .day")[0];
		expect(label.getBoundingClientRect().top)
			.toBeGreaterThanOrEqual(list().getBoundingClientRect().top);
	} finally {
		terminal.send("\x11");
		await session.closed;
	}
});

test("on a wide screen the list keeps to the left and the bars' text lines up with it", async () => {
	for (const [
		cols,
		docked,
	] of [[200, true], [200, false], [130, true]] as const) {
		const terminal = new FakeTerminal({cols, rows: 12});
		const session = await openApp(
			store,
			{...config, hideFolders: !docked},
			{transport: terminal.transport, cellSize: CELL},
		);
		const document = session.term.document as any;
		const box = (selector: string) =>
			document.querySelector(selector)?.getBoundingClientRect();
		try {
			for (let i = 0; i < 200 && !box(".row"); i++) {
				await new Promise((resolve) => setTimeout(resolve, 10));
			}

			expect(!!box(".side")).toBe(docked);
			const row = box(".row");
			const left = box(".row .flag").left;
			const right = box(".row .date").right;
			expect(box(".titlebar .name").left).toBe(left);
			expect(box(".titlebar .count").right).toBe(right);
			expect(box(".list-status .notice").left).toBe(left);
			expect(box(".list-status > :last-child").right).toBe(right);
			// The list keeps to 140 columns, against the folder pane or the
			// screen's left edge.
			const view = box(".view");
			expect(Math.min(row.width, 140 * CELL.width)).toBe(row.width);
			expect(row.left).toBe(view.left);
			expect(view.left).toBe(docked ? 22 * CELL.width : 0);
		} finally {
			await session.close();
		}
	}
});

test("rows from today and yesterday show the time, older ones the day", () => {
	const now = new Date(2027, 0, 2, 9, 0);
	expect(formatDate(new Date(2027, 0, 2, 7, 38), now)).toBe("07:38");
	expect(formatDate(new Date(2027, 0, 1, 21, 5), now)).toBe("21:05");
	expect(formatDate(new Date(2026, 11, 31, 23, 59), now)).toBe("Dec 2026");
	const march = new Date(2027, 2, 2, 9, 0);
	expect(formatDate(new Date(2027, 2, 1, 8, 0), march)).toBe("08:00");
	expect(formatDate(new Date(2027, 1, 28, 8, 0), march)).toBe("Feb 28");
});
