import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {LocalStore} from "../src/mailbox.ts";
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
		const root = await mkdtemp(join(tmpdir(), "riposte-reveal-"));
		const store = new LocalStore(root);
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
		const inView = (index: number) => {
			const rect = emails()[index].getBoundingClientRect();
			return rect.top >= box().top && rect.bottom <= box().bottom;
		};
		const atTop = (index: number) =>
			emails()[index].getBoundingClientRect().top === box().top;
		try {
			await until(() => document.querySelector(".row"));
			await press("\r");
			await until(() => emails().length === 3);
			await until(() => emails()[1].querySelector("mail-view"));
			expect(inView(1)).toBe(false);
			emails()[1].querySelector(".email-line").focus();
			await until(() => inView(1));
			emails()[2].querySelector(".email-line").focus();
			await press("\r");
			await until(() => emails()[2].querySelector("mail-view"));
			await until(() => inView(2));
			emails()[0].querySelector(".email-line").focus();
			await until(() => atTop(0));
		} finally {
			terminal.send("q");
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);

test(
	"clicking a folded email that was opened before opens it and keeps it open",
	async () => {
		const root = await mkdtemp(join(tmpdir(), "riposte-click-"));
		const store = new LocalStore(root);
		await store.saveTo(".", mail(1, "The first card."), {seen: true});
		await store.saveTo(
			".",
			mail(2, "The second card.", "<loom-1@example.com>"),
			{seen: true},
		);
		await store.saveTo(
			".",
			mail(3, "The third card.", "<loom-2@example.com>"),
			{seen: true},
		);
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const terminal = new FakeTerminal({cols: 60, rows: 30});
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
		const emails = () => [...document.querySelectorAll(".pager .email")];
		const line = (index: number) =>
			emails()[index].querySelector(".email-line");
		const open =
			(index: number) => !!emails()[index].querySelector("mail-view");
		try {
			await until(() => document.querySelector(".row"));
			await type(terminal, session.term, "\r");
			await until(() => emails().length === 3);
			await click(terminal, session.term, line(2));
			await until(() => open(2));
			await click(terminal, session.term, line(2));
			await until(() => !open(2));
			await click(terminal, session.term, line(1));
			await until(() => open(1));
			await click(terminal, session.term, line(2));
			await until(() => open(2));
			await new Promise((resolve) => setTimeout(resolve, 300));
			expect(open(2)).toBe(true);
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);
