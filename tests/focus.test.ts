import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {LocalStore} from "../src/mailbox.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, frame} from "./terminal.ts";

function mail(n: number, body: string, inReplyTo = ""): Uint8Array {
	return new TextEncoder().encode(
		[
			"From: Ada <ada@example.com>",
			"To: you@example.com",
			"Subject: Looms",
			`Date: Tue, ${n} Jan 2030 10:00:00 +0000`,
			`Message-ID: <focus-${n}@example.com>`,
			...inReplyTo ? [`In-Reply-To: ${inReplyTo}`] : [],
			"Content-Type: text/html; charset=utf-8",
			"",
			body,
			"",
		].join("\r\n"),
	);
}

test(
	"focus inside an email draws no outline around it",
	async () => {
		const root = await mkdtemp(join(tmpdir(), "riposte-focus-"));
		const store = new LocalStore(root);
		await store.saveTo(".", mail(1, "First.\r\n\r\n> Quoted."), {seen: true});
		await store.saveTo(
			".",
			mail(
				2,
				'<p>Second, with <a href="https://example.com/">a link</a>.</p>',
				"<focus-1@example.com>",
			),
			{seen: false},
		);
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const terminal = new FakeTerminal({cols: 60, rows: 24});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const window = session.term.window as any;
		const until = async (check: () => unknown) => {
			for (let i = 0; i < 200 && !check(); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			expect(!!check()).toBe(true);
		};
		try {
			await until(() => document.querySelector(".row"));
			terminal.send("\r");
			const host = () =>
				document.querySelector(".pager .email.active mail-view");
			await until(() => host() && host().shadowRoot.querySelector("a"));
			host().shadowRoot.querySelector("a").focus();
			await frame(session.term);
			expect(window.getComputedStyle(host()).getPropertyValue("outline-style"))
				.toBe("none");
			const line = document.querySelector(".pager .email.active .headers");
			line.focus();
			await frame(session.term);
			expect(window.getComputedStyle(line).getPropertyValue("outline-style"))
				.toBe("none");
			const screen = session.term.renderANSI()
				.replace(/\x1b\[(?:[34]8;(?:2(?:;\d+){3}|5;\d+);?)/g, "\x1b[");
			expect(/\x1b\[[0-9;]*\b53\b/.test(screen)).toBe(false);
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);

test(
	"J brings the next email to the top, and the header stays on it",
	async () => {
		const root = await mkdtemp(join(tmpdir(), "riposte-focus-"));
		const store = new LocalStore(root);
		const long = (n: number, lines = 20) =>
			Array.from({length: lines}, (_, i) => `<p>Email ${n}, line ${i}.</p>`)
				.join("");
		await store.saveTo(".", mail(1, long(1)), {seen: false});
		await store.saveTo(".", mail(2, long(2, 2), "<focus-1@example.com>"), {
			seen: false,
		});
		await store.saveTo(".", mail(3, long(3), "<focus-2@example.com>"), {
			seen: false,
		});
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const terminal = new FakeTerminal({cols: 60, rows: 24});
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
		const active = () => [...document.querySelectorAll(".pager .email")]
			.findIndex((email: any) => email.classList.contains("active"));
		const date = () =>
			document.querySelector(".email.active .headers .date").textContent;
		try {
			await until(() => document.querySelector(".row"));
			terminal.send("\r");
			await until(() =>
				document.querySelectorAll(".pager .email.open mail-view").length === 3);
			expect(date()).toContain("Jan 1");
			terminal.send("J");
			await until(() => active() === 1);
			for (let i = 0; i < 5; i++) {
				await frame(session.term);
			}

			const scroller = document.querySelector(".pager .email").parentElement
				.parentElement;
			const line = document.querySelectorAll(".pager .email > .headers")[1];
			expect(active()).toBe(1);
			expect(date()).toContain("Jan 2");
			expect(
				Math.round(
					line.getBoundingClientRect().top -
						scroller.getBoundingClientRect().top,
				),
			).toBe(0);
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);
