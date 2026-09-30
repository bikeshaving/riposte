import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {LocalStore} from "../src/mailbox.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

test("the drawn cursor follows typing through Markdown syntax and spaces", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-cursor-"));
	const terminal = new FakeTerminal({cols: 60, rows: 12});
	const config = {
		from: "me@example.com",
		maildir: root,
		remote: false,
		smtp: null,
		imap: null,
		bindings: {mailbox: {}, message: {}},
	};
	const session = await openApp(new LocalStore(root), config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const press = (keys: string) => type(terminal, session.term, keys);
	try {
		await new Promise((resolve) => setTimeout(resolve, 300));
		await press("c");
		await press("\x1b");
		await press("i");
		const columns: number[] = [];
		for (const key of "Hello *world* x") {
			const start = terminal.output.length;
			await press(key);
			const moves = [
				...terminal.output.slice(start).matchAll(/\x1b\[(\d+);(\d+)H/g),
			];
			columns.push(Number(moves.at(-1)![2]));
		}

		const steps = columns.slice(1).map((column, i) => column - columns[i]);
		expect(steps).toEqual(Array(steps.length).fill(1));
	} finally {
		await session.term.dispose();
	}
});

test("a long unbroken word wraps inside the editor", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-cursor-"));
	const terminal = new FakeTerminal({cols: 60, rows: 12});
	const config = {
		from: "me@example.com",
		maildir: root,
		remote: false,
		smtp: null,
		imap: null,
		bindings: {mailbox: {}, message: {}},
	};
	const session = await openApp(new LocalStore(root), config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const press = (keys: string) => type(terminal, session.term, keys);
	try {
		await new Promise((resolve) => setTimeout(resolve, 300));
		await press("c");
		await press("\x1b");
		await press("i");
		await press("a".repeat(80));
		const document = session.term.document as any;
		const editor = document.querySelector(".editor").getBoundingClientRect();
		const line = document.querySelector(".text > div").getBoundingClientRect();
		expect(line.right).toBeLessThanOrEqual(editor.right);
		expect(line.height).toBeGreaterThan(CELL.height);
		await new Promise((resolve) => setTimeout(resolve, 400));
		const preview = document.querySelector(".preview").getBoundingClientRect();
		const paragraph = document
			.querySelector(".preview mail-view")
			.shadowRoot.querySelector("p")
			.getBoundingClientRect();
		expect(paragraph.right).toBeLessThanOrEqual(preview.right);
		expect(paragraph.height).toBeGreaterThan(CELL.height);
	} finally {
		await session.term.dispose();
	}
});
