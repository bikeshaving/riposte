import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {FakeIMAPStore} from "../src/demo.ts";
import {openApp} from "../src/start.tsx";
import {CELL, click, FakeTerminal, frame, type} from "./terminal.ts";

function mail(n: number, body: string, inReplyTo = ""): Uint8Array {
	return new TextEncoder().encode(
		[
			"From: Ada <ada@example.com>",
			"To: you@example.com",
			"Subject: Looms",
			`Date: Tue, ${n} Jan 2030 10:00:00 +0000`,
			`Message-ID: <loom-${n}@example.com>`,
			...inReplyTo ? [`In-Reply-To: ${inReplyTo}`] : [],
			"",
			body,
			"",
		].join("\r\n"),
	);
}

// What went wrong where nothing awaited it, for a failure to report.
const stray: string[] = [];
for (const event of ["unhandledRejection", "uncaughtException"] as const) {
	process.on(event, (err: unknown) => {
		stray.push(err instanceof Error ? err.stack ?? err.message : String(err));
	});
}

const consoleError = console.error;
console.error = (...args: unknown[]) => {
	stray.push(args.map(String).join(" "));
	consoleError(...args);
};

// Waits for check, or fails saying what it waited for and what was shown.
async function waitFor(document: any, check: () => unknown): Promise<void> {
	for (let i = 0; i < 400 && !check(); i++) {
		await new Promise((resolve) => setTimeout(resolve, 20));
	}

	if (!check()) {
		throw new Error(
			`Gave up waiting for ${check.toString()}; rows ${
				document.querySelectorAll(".row").length
			}, emails ${
				document.querySelectorAll(".pager .email").length
			}, focus ${document.activeElement?.className}, notice ${
				JSON.stringify(document.querySelector(".notice")?.textContent)
			}, errors ${JSON.stringify(stray)}`,
		);
	}
}

test(
	"a reply is written inside the conversation, which keeps working around it",
	async () => {
		const root = await mkdtemp(join(tmpdir(), "riposte-inline-"));
		const store = await FakeIMAPStore.start();
		await store.saveTo(".", mail(1, "The first card."), {seen: true});
		await store.saveTo(
			".",
			mail(2, "The second card.", "<loom-1@example.com>"),
			{seen: true},
		);
		const config: Config = {
			from: "you@example.com",
			smtp: null,
			imap: null,
			statePath: join(root, "riposte.db"),
		};
		const terminal = new FakeTerminal({cols: 80, rows: 30});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const press = (keys: string) => type(terminal, session.term, keys);
		const until = (check: () => unknown) => waitFor(document, check);
		const lines = () =>
			[...document.querySelectorAll(".pager .email:not(.draft-entry)")];
		const shown = (email: any) => {
			const view = email.querySelector("mail-view");
			return view ? view.shadowRoot.textContent : "";
		};
		try {
			await until(() => document.querySelector(".row"));
			await press("\r");
			await until(() => lines().length === 2);
			await press("r");
			await until(() => document.querySelector(".pager .compose"));
			await press("Brass, I think.");
			await press("\x17");
			expect(document.activeElement.closest(".dock")).toBe(null);
			await press("\x17");
			expect(document.activeElement.className).toBe("text");
			await press(" Iron rusts.");
			await press("\n");
			await press("Soon.");
			const area =
				document.querySelector(".pager .compose .editor content-area");
			expect(area.value.startsWith("Brass, I think. Iron rusts.\nSoon.\n"))
				.toBe(true);
			expect(shown(lines()[0])).toContain("The first card.");
			document.querySelector(".pager .scroller").scrollTop = 0;
			await frame(session.term);
			await click(terminal, session.term, lines()[0].querySelector(".headers"));
			await until(() => lines()[0].classList.contains("active"));
			expect(document.querySelector(".pager .compose .text").textContent)
				.toContain("Brass, I think.");
			await press("\x1b");
			await until(() => document.querySelector(".drawer-bar"));
			expect(document.querySelector(".pager .compose")).toBe(null);
			expect(document.querySelector(".pager .scroller .draft-entry")).toBe(
				null,
			);
			expect(document.querySelector(".draft-entry .draft-text").textContent)
				.toBe("Brass, I think. Iron rusts.");
			await until(() =>
				document.activeElement.closest(".draft-entry"));
			await press("\r");
			await until(() => document.querySelector(".pager .compose"));
			expect(document.querySelector(".pager .compose .text").textContent)
				.toContain("Brass, I think.");
			await press("\x1b");
			await until(() => !document.querySelector(".pager .compose"));
			await press("q");
			await until(() => !document.querySelector(".pager"));
			await press("r");
			await until(() => document.querySelector(".pager .compose"));
			expect(document.querySelector(".pager .compose .text").textContent)
				.toContain("Brass, I think.");
			await press("\x1b");
			await until(() => !document.querySelector(".pager"));
			expect(document.querySelector(".row")).not.toBe(null);
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);

test(
	"d on the draft bar deletes the draft after asking, and z brings it back",
	async () => {
		const root = await mkdtemp(join(tmpdir(), "riposte-discard-"));
		const store = await FakeIMAPStore.start();
		await store.saveTo(".", mail(1, "The first card."), {seen: true});
		const config: Config = {
			from: "you@example.com",
			smtp: null,
			imap: null,
			statePath: join(root, "riposte.db"),
		};
		// A server takes a moment to save, so d can come while Esc's save is
		// still going.
		const save = store.save.bind(store);
		store.save = async (...args: Parameters<typeof save>) => {
			await new Promise((resolve) => setTimeout(resolve, 300));
			return save(...args);
		};
		const terminal = new FakeTerminal({cols: 80, rows: 30});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const press = (keys: string) => type(terminal, session.term, keys);
		const until = (check: () => unknown) => waitFor(document, check);
		const body = () =>
			document.querySelector(".compose .editor content-area").value;
		try {
			await until(() => document.querySelector(".row"));
			await press("\r");
			await until(() => document.querySelector(".pager"));
			await press("r");
			await until(() => document.querySelector(".compose"));
			await press("Never mind");
			await press("\x1b");
			await until(() =>
				document.activeElement.classList.contains("drawer-bar"));
			await press("d");
			await until(() => document.querySelector(".prompt.confirm"));
			await press("y");
			await until(
				() =>
					document
						.querySelector(".notice")
						?.textContent.startsWith("Draft deleted."),
			);
			expect(document.querySelector(".drawer-bar")).toBe(null);
			await press("u");
			await until(() => document.querySelector(".drawer-bar"));
			await press("r");
			await until(() => document.querySelector(".compose"));
			expect(body().startsWith("Never mind")).toBe(true);
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);

test(
	"dragging the line above a reply resizes it",
	async () => {
		const root = await mkdtemp(join(tmpdir(), "riposte-split-"));
		const store = await FakeIMAPStore.start();
		await store.saveTo(".", mail(1, "The first card."), {seen: true});
		const config: Config = {
			from: "you@example.com",
			smtp: null,
			imap: null,
			statePath: join(root, "riposte.db"),
		};
		const terminal = new FakeTerminal({cols: 80, rows: 40});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const press = (keys: string) => type(terminal, session.term, keys);
		const until = (check: () => unknown) => waitFor(document, check);
		const dock = () => document.querySelector(".pager .dock");
		const top = () =>
			Math.round(dock().getBoundingClientRect().top / CELL.height);
		const drag = async (from: number, to: number) => {
			terminal.send(`\x1b[<0;10;${from + 1}M`);
			await new Promise((resolve) => setTimeout(resolve, 10));
			terminal.send(`\x1b[<32;10;${to + 1}M`);
			await new Promise((resolve) => setTimeout(resolve, 10));
			terminal.send(`\x1b[<0;10;${to + 1}m`);
			await press("");
		};
		try {
			await until(() => document.querySelector(".row"));
			await press("\r");
			await until(() => document.querySelector(".pager"));
			await press("r");
			await until(() => document.querySelector(".pager .compose"));
			const before = top();
			await drag(before, before - 8);
			await until(() => top() === before - 8);
			await drag(top(), 2);
			await until(() => top() < before - 8);
			expect(top()).toBeGreaterThan(2);
			await drag(top(), 39);
			await until(
				() => dock().getBoundingClientRect().height / CELL.height <= 10,
			);
			expect(Math.round(dock().getBoundingClientRect().height / CELL.height))
				.toBeGreaterThanOrEqual(9);
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);

test("a key typed while a conversation opens acts on it once it's open", async () => {
	const store = await FakeIMAPStore.start();
	await store.saveTo(".", mail(1, "The first card."), {seen: true});
	await store.saveTo(".", mail(2, "The second card.", "<loom-1@example.com>"), {
		seen: true,
	});
	const read = store.read.bind(store);
	store.read = async (id) => {
		await new Promise((resolve) => setTimeout(resolve, 300));
		return read(id);
	};
	const terminal = new FakeTerminal({cols: 80, rows: 30});
	const session = await openApp(
		store,
		{from: "you@example.com", smtp: null, imap: null},
		{transport: terminal.transport, cellSize: CELL},
	);
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	try {
		await waitFor(document, () => document.querySelector(".row"));
		await press("\r");
		await press("r");
		await waitFor(document, () => document.querySelector(".pager .compose"));
	} finally {
		await session.close();
	}
});

test("Ctrl+C while writing keeps the draft in Drafts", async () => {
	const store = await FakeIMAPStore.start();
	await store.saveTo(".", mail(1, "The first card."), {seen: true});
	const saved: string[] = [];
	const save = store.save.bind(store);
	store.save = (role, raw, ...rest) => {
		saved.push(
			`${role}: ${new TextDecoder().decode(raw).match(/^Subject: (.*)$/m)?.[1]}`,
		);
		return save(role, raw, ...rest);
	};
	const terminal = new FakeTerminal({cols: 80, rows: 30});
	const session = await openApp(
		store,
		{from: "you@example.com", smtp: null, imap: null},
		{transport: terminal.transport, cellSize: CELL},
	);
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	await waitFor(document, () => document.querySelector(".row"));
	await press("c");
	await waitFor(document, () => document.querySelector(".compose"));
	await press("ada@example.com\t");
	await press("\t");
	await press("Half written\t");
	await press("Not done yet.");
	terminal.send("\x03");
	await session.closed;
	expect(saved).toEqual(["drafts: Half written"]);
});

test("a second Ctrl+C quits, even with text selected", async () => {
	const store = await FakeIMAPStore.start();
	await store.saveTo(".", mail(1, "The first card."), {seen: true});
	const terminal = new FakeTerminal({cols: 80, rows: 30});
	const copied: string[] = [];
	const session = await openApp(
		store,
		{from: "you@example.com", smtp: null, imap: null},
		{
			transport: terminal.transport,
			cellSize: CELL,
			clipboard: {
				env: {},
				platform: "darwin",
				run: (_, __, input) => {
					copied.push(input);
					return Promise.resolve();
				},
			},
		},
	);
	const document = session.term.document as any;
	const window = session.term.window as any;
	let closed = false;
	void session.closed.then(() => closed = true);
	await waitFor(document, () => document.querySelector(".row"));
	window.getSelection().selectAllChildren(document.querySelector(".row"));
	terminal.send("\x03");
	await waitFor(document, () => copied.length === 1);
	expect(closed).toBe(false);
	terminal.send("\x03");
	await session.closed;
});

test("Esc from a reply focuses its draft, below a bar of earlier emails", async () => {
	const store = await FakeIMAPStore.start();
	const long = (n: number) =>
		Array.from({length: 20}, (_, i) => `Card ${n}, line ${i + 1}.`).join("\n");
	await store.saveTo(".", mail(1, long(1)), {seen: true});
	await store.saveTo(".", mail(2, long(2), "<loom-1@example.com>"), {
		seen: true,
	});
	await store.saveTo(".", mail(3, long(3), "<loom-2@example.com>"), {
		seen: true,
	});
	const terminal = new FakeTerminal({cols: 80, rows: 20});
	const session = await openApp(
		store,
		{from: "you@example.com", smtp: null, imap: null},
		{transport: terminal.transport, cellSize: CELL},
	);
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	try {
		await waitFor(document, () => document.querySelector(".row"));
		await press("\r");
		await waitFor(document, () => document.querySelector(".earlier"));
		await press("r");
		await waitFor(document, () => document.querySelector(".compose"));
		await press("Never mind");
		await press("\x1b");
		await waitFor(document, () =>
			document.activeElement.classList.contains("draft-entry"));
		await press("d");
		expect(document.querySelector(".prompt.confirm").textContent)
			.toBe("Delete this draft? y/n");
	} finally {
		await session.close();
	}
});

test("Ctrl+D while writing deletes the draft after asking, and u brings it back", async () => {
	const store = await FakeIMAPStore.start();
	await store.saveTo(".", mail(1, "The first card."), {seen: true});
	const terminal = new FakeTerminal({cols: 100, rows: 30});
	const session = await openApp(
		store,
		{from: "you@example.com", smtp: null, imap: null},
		{transport: terminal.transport, cellSize: CELL},
	);
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const until = (check: () => unknown) => waitFor(document, check);
	const notice = () => document.querySelector(".notice")?.textContent ?? "";
	const rows = () =>
		[...document.querySelectorAll(".row .subject")].map((row: any) =>
			row.textContent);
	try {
		await until(() => document.querySelector(".row"));
		await press("c");
		await until(() => document.querySelector(".compose"));
		await press("ada@example.com\t");
		await press("\t");
		await press("Never sent\t");
		await press("Not this one.");
		expect(document.querySelector(".compose .status").textContent)
			.toContain("Ctrl+D delete");
		await press("\x04");
		expect(document.querySelector(".prompt.confirm").textContent)
			.toBe("Delete this draft? y/n");
		await press("y");
		await until(() => !document.querySelector(".compose"));
		expect(notice()).toBe("Draft deleted. u undoes.");
		await press("u");
		await until(() => document.querySelector(".compose"));
		expect(document.querySelector(".compose").textContent)
			.toContain("Not this one.");

		// Saved, then deleted from Drafts, where its row goes too.
		await press("\x1b");
		await until(() => notice() === "Saved to Drafts.");
		await press("gd");
		await until(() => rows().some((row) => row.includes("Never sent")));
		await press("\r");
		await until(() => document.querySelector(".compose"));
		await press("\x04");
		await press("y");
		await until(() => notice() === "Draft deleted. u undoes.");
		expect(rows().some((row) => row.includes("Never sent"))).toBe(false);
		await press("u");
		await until(() => rows().some((row) => row.includes("Never sent")));
	} finally {
		await session.close();
	}
});
