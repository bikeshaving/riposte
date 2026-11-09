import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {LocalStore} from "../src/mailbox.ts";
import {openApp} from "../src/start.tsx";
import {CELL, click, FakeTerminal, frame, type} from "./terminal.ts";

const COUNT = 400;

function mail(n: number): Uint8Array {
	const date = new Date(Date.UTC(2030, 0, 1) + n * 60_000).toUTCString()
		.replace("GMT", "+0000");
	return new TextEncoder().encode(
		[
			"From: Ada <ada@example.com>",
			"To: you@example.com",
			`Subject: Loom ${n}`,
			`Date: ${date}`,
			`Message-ID: <window-${n}@example.com>`,
			"Content-Type: text/plain; charset=utf-8",
			"",
			`Card ${n}.`,
			"",
		].join("\r\n"),
	);
}

test(
	"a long list draws only the rows near the screen and still reaches every row",
	async () => {
		const root = await mkdtemp(join(tmpdir(), "riposte-window-"));
		const store = new LocalStore(root);
		for (let n = 0; n < COUNT; n++) {
			await store.saveTo(".", mail(n), {seen: true});
		}

		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const terminal = new FakeTerminal({cols: 80, rows: 24});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const until = async (check: () => unknown) => {
			for (let i = 0; i < 300 && !check(); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			expect(!!check()).toBe(true);
		};
		const status = () =>
			document.querySelector(".list-status").textContent as string;
		const screen = () =>
			session.term.renderANSI().replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
		try {
			await until(() => status().includes(`1/${COUNT}`));
			expect(document.querySelectorAll(".list > .row").length)
				.toBeLessThan(COUNT / 2);
			expect(screen()).toContain(`Loom ${COUNT - 1}`);

			await type(terminal, session.term, "\x1b[F");
			await until(() => status().includes(`${COUNT}/${COUNT}`));
			await frame(session.term);
			expect(screen()).toContain("Loom 0");
			expect(document.querySelectorAll(".list > .row").length)
				.toBeLessThan(COUNT / 2);

			const rows = Array.from(document.querySelectorAll(".list > .row"));
			const target = rows.find((row: any) =>
				/Loom 3$/.test(row.querySelector(".subject").textContent.trim()),
			) as any;
			await click(terminal, session.term, target);
			await until(() => status().includes(`${COUNT - 3}/${COUNT}`));

			await type(terminal, session.term, "\x1b[H");
			await until(() => status().includes(`1/${COUNT}`));
			await frame(session.term);
			expect(screen()).toContain(`Loom ${COUNT - 1}`);
		} finally {
			terminal.send("\x11");
			await session.closed;
		}
	},
	60_000,
);
