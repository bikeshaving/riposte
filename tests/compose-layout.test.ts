import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import type {Config} from "../src/config.ts";
import {writeDemo} from "../src/demo.ts";
import {LocalStore} from "../src/mailbox.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

test(
	"a long draft scrolls inside the editor, not the whole screen",
	async () => {
		const root = await mkdtemp(join(tmpdir(), "riposte-compose-"));
		const store = new LocalStore(root);
		await writeDemo(store);
		const config: Config = {
			from: "you@example.com",
			maildir: root,
			remote: false,
			smtp: null,
			imap: null,
			bindings: {mailbox: {}, message: {}},
		};
		const terminal = new FakeTerminal({cols: 100, rows: 20});
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const until = async (check: () => unknown) => {
			for (let i = 0; i < 300 && !check(); i++) {
				await new Promise((resolve) => setTimeout(resolve, 10));
			}

			expect(!!check()).toBe(true);
		};
		try {
			await until(() => document.querySelectorAll(".row").length > 0);
			await type(terminal, session.term, "c");
			await until(() => document.querySelector(".compose"));
			await type(terminal, session.term, "\t\t\t");
			await type(
				terminal,
				session.term,
				Array.from({length: 25}, (_, i) => `line ${i + 1}\r`).join(""),
			);

			const editor = document.querySelector(".editor");
			const last = [...document.querySelectorAll(".text > div")]
				.find((line: any) => line.textContent === "line 25");
			await until(() => editor.scrollTop > 0);
			expect(document.querySelector(".titlebar").getBoundingClientRect().top)
				.toBe(0);
			expect(document.documentElement.scrollTop).toBe(0);
			const box = editor.getBoundingClientRect();
			const line = last.getBoundingClientRect();
			expect(line.top >= box.top && line.bottom <= box.bottom).toBe(true);
		} finally {
			await type(terminal, session.term, "\x1b");
			await until(() => !document.querySelector(".compose"));
			terminal.send("q");
			await session.closed;
		}
	},
	60_000,
);
