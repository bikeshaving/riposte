import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {LocalStore} from "../src/mailbox.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

function mail(n: number, subject: string): Uint8Array {
	return new TextEncoder().encode(
		[
			"From: Ada <ada@example.com>",
			"To: you@example.com",
			`Subject: ${subject}`,
			`Date: Tue, ${n} Jan 2030 10:00:00 +0000`,
			`Message-ID: <next-${n}@example.com>`,
			"Content-Type: text/plain; charset=utf-8",
			"",
			`About ${subject}.`,
			"",
		].join("\r\n"),
	);
}

test(
	"n goes to the next conversation after new mail rebuilds the list",
	async () => {
		const root = await mkdtemp(join(tmpdir(), "riposte-next-"));
		const store = new LocalStore(root);
		let changed = () => undefined as unknown;
		Object.assign(store, {
			watch(_folder: unknown, onchange: () => unknown) {
				changed = onchange;
				return () => undefined;
			},
		});
		await store.saveTo(".", mail(1, "Axles"), {seen: true});
		await store.saveTo(".", mail(2, "Bearings"), {seen: true});
		await store.saveTo(".", mail(3, "Cams"), {seen: true});
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const terminal = new FakeTerminal({cols: 80, rows: 24});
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
		const subject = () =>
			document.querySelector(".pager .headers .subject")?.textContent ?? "";
		try {
			await until(() => document.querySelectorAll(".row").length === 3);
			await press("j\r");
			await until(() => subject() === "Bearings");
			await store.saveTo(".", mail(4, "Dials"), {seen: true});
			changed();
			await new Promise((resolve) => setTimeout(resolve, 300));
			await press("");
			await press("n");
			await until(() => subject() === "Axles");
			await press("p");
			await until(() => subject() === "Bearings");
			await press("p");
			await until(() => subject() === "Cams");
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	30_000,
);
