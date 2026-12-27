import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {FakeIMAPStore} from "../src/demo.ts";
import {openApp} from "../src/start.tsx";
import {CELL, click, FakeTerminal, type} from "./terminal.ts";

const LONG = Array.from({length: 30}, (_, i) => `Line ${i + 1}.`)
	.join("\r\n\r\n");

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

test(
	"an email opened or focused in a conversation scrolls fully into view",
	async () => {
		const store = await FakeIMAPStore.start();
		await store.saveTo(".", mail(1, "Short note."), {seen: true});
		await store.saveTo(
			".",
			mail(2, "Another short note.", "<loom-1@example.com>"),
			{seen: false},
		);
		await store.saveTo(".", mail(3, LONG, "<loom-2@example.com>"), {
			seen: false,
		});
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const terminal = new FakeTerminal({cols: 60, rows: 20});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const press = (keys: string) => type(terminal, session.term, keys);
		const until = async (check: () => unknown) => {
			for (let i = 0; i < 200 && !check(); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			expect(!!check()).toBe(true);
		};
		const emails = () => [...document.querySelectorAll(".pager .email")];
		const box = () => document.querySelector(".pager .scroller")
			.getBoundingClientRect();
		const atTop = (index: number) =>
			emails()[index].getBoundingClientRect().top === box().top;
		try {
			await until(() => document.querySelector(".row"));
			await press("\r");
			await until(() => emails().length === 3);
			await until(() => emails()[1].querySelector("mail-view"));
			await until(() => atTop(1));
			emails()[0].querySelector(".headers").focus();
			await until(() => atTop(0));
			emails()[2].querySelector(".headers").focus();
			await until(() => atTop(2));
		} finally {
			terminal.send("q");
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);

test(
	"every email starts open, and each one's header stays on top, even the short last one",
	async () => {
		const store = await FakeIMAPStore.start();
		await store.saveTo(".", mail(1, "Short note."), {seen: true});
		await store.saveTo(".", mail(
			2,
			LONG,
			"<loom-1@example.com>",
		), {seen: true});
		await store.saveTo(".", mail(3, "Short reply.", "<loom-2@example.com>"), {
			seen: true,
		});
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const terminal = new FakeTerminal({cols: 60, rows: 30});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const press = (keys: string) => type(terminal, session.term, keys);
		const until = async (check: () => unknown) => {
			for (let i = 0; i < 200 && !check(); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			expect(!!check()).toBe(true);
		};
		const emails = () => [...document.querySelectorAll(".pager .email")];
		const header = (index: number) => emails()[index].querySelector(".headers");
		const active = () =>
			emails().findIndex((email: any) => email.classList.contains("active"));
		const scroller = () => document.querySelector(".pager .scroller");
		const stuck = (index: number) =>
			header(index).getBoundingClientRect().top ===
				scroller().getBoundingClientRect().top;
		try {
			await until(() => document.querySelector(".row"));
			await press("\r");
			await until(() => emails().length === 3);
			await until(() =>
				emails().every((email: any) => email.querySelector("mail-view")));
			await until(() => active() === 2 && stuck(2));
			await press("\x1b[H");
			await until(() => active() === 0 && stuck(0));
			await click(terminal, session.term, header(1));
			await until(() => active() === 1 && stuck(1));
			const at = scroller().scrollTop;
			await press("\x04");
			await until(() => scroller().scrollTop > at);
			expect(stuck(1)).toBe(true);
			expect(active()).toBe(1);
			await press("J");
			await until(() => active() === 2 && stuck(2));
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);

test(
	"a conversation that fits on the screen shows whole, and the bar counts only the emails above it",
	async () => {
		const store = await FakeIMAPStore.start();
		await store.saveTo(".", mail(1, "Short note."), {seen: true});
		await store.saveTo(
			".",
			mail(2, "Another short note.", "<loom-1@example.com>"),
			{seen: true},
		);
		await store.saveTo(".", mail(3, "Short reply.", "<loom-2@example.com>"), {
			seen: true,
		});
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const terminal = new FakeTerminal({cols: 60, rows: 40});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const press = (keys: string) => type(terminal, session.term, keys);
		const until = async (check: () => unknown) => {
			for (let i = 0; i < 200 && !check(); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			expect(!!check()).toBe(true);
		};
		const emails = () => [...document.querySelectorAll(".pager .email")];
		const active = () =>
			emails().findIndex((email: any) => email.classList.contains("active"));
		const scroller = () => document.querySelector(".pager .scroller");
		const earlier = () =>
			document.querySelector(".pager .earlier .count")?.textContent ?? "";
		try {
			await until(() => document.querySelector(".row"));
			await press("\r");
			await until(() => emails().length === 3);
			await until(() =>
				emails().every((email: any) => email.querySelector("mail-view")));
			await new Promise((resolve) => setTimeout(resolve, 300));
			expect(active()).toBe(2);
			expect(scroller().scrollTop).toBe(0);
			expect(scroller().scrollHeight).toBe(scroller().clientHeight);
			expect(earlier()).toBe("");
			expect(emails()[0].getBoundingClientRect().top)
				.toBe(scroller().getBoundingClientRect().top);
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);

test(
	"a conversation taller than the screen says how many emails are above it",
	async () => {
		const store = await FakeIMAPStore.start();
		await store.saveTo(".", mail(1, "Short note."), {seen: true});
		await store.saveTo(".", mail(
			2,
			LONG,
			"<loom-1@example.com>",
		), {seen: true});
		await store.saveTo(".", mail(3, "Short reply.", "<loom-2@example.com>"), {
			seen: true,
		});
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const terminal = new FakeTerminal({cols: 60, rows: 20});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const press = (keys: string) => type(terminal, session.term, keys);
		const until = async (check: () => unknown) => {
			for (let i = 0; i < 200 && !check(); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			expect(!!check()).toBe(true);
		};
		const emails = () => [...document.querySelectorAll(".pager .email")];
		const active = () =>
			emails().findIndex((email: any) => email.classList.contains("active"));
		const earlier = () =>
			document.querySelector(".pager .earlier .count")?.textContent ?? "";
		try {
			await until(() => document.querySelector(".row"));
			await press("\r");
			await until(() => emails().length === 3);
			await until(() => active() === 2 && earlier() === "2 earlier emails");
			await press("K");
			await until(() => active() === 1 && earlier() === "1 earlier email");
			await press("K");
			await until(() => active() === 0 && earlier() === "");
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);

test(
	"what an email lifts with z-index stays under its header",
	async () => {
		const store = await FakeIMAPStore.start();
		const lines = Array.from({length: 30}, (_, i) => `<p>Line ${i + 1}.</p>`)
			.join("");
		await store.saveTo(
			".",
			new TextEncoder().encode(
				[
					"From: Ada <ada@example.com>",
					"To: you@example.com",
					"Subject: Looms",
					"Date: Tue, 1 Jan 2030 10:00:00 +0000",
					"Message-ID: <loom-1@example.com>",
					"Content-Type: text/html",
					"",
					`<div style="position: relative; z-index: 5">Lifted</div>${lines}`,
					"",
				].join("\r\n"),
			),
			{seen: true},
		);
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const terminal = new FakeTerminal({cols: 60, rows: 20});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const until = async (check: () => unknown) => {
			for (let i = 0; i < 200 && !check(); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			expect(!!check()).toBe(true);
		};
		try {
			await until(() => document.querySelector(".row"));
			await type(terminal, session.term, "\r");
			await until(() => document.querySelector(".pager mail-view"));
			const headers = document.querySelector(".pager .headers");
			const scroller = document.querySelector(".pager .scroller");
			const box = headers.getBoundingClientRect();
			scroller.scrollTop = 2 * CELL.height;
			await until(() => scroller.scrollTop > 0);
			expect(headers.getBoundingClientRect().top).toBe(box.top);
			for (let y = box.top; y < box.bottom; y += CELL.height) {
				const hit = document.elementFromPoint(box.left + CELL.width, y + 1);
				expect(headers.contains(hit)).toBe(true);
			}
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);
