import {expect, test} from "@b9g/libuild/test";

import {writeDemo} from "../src/demo.ts";
import {FakeIMAPStore} from "../src/fakeimap.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

test("the drawn cursor follows typing through Markdown syntax and spaces", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 12});
	const config = {from: "me@example.com", smtp: null, imap: null};
	const session = await openApp(await FakeIMAPStore.start(), config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const press = (keys: string) => type(terminal, session.term, keys);
	try {
		await new Promise((resolve) => setTimeout(resolve, 300));
		await press("c");
		await press("\t\t\t");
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
	const terminal = new FakeTerminal({cols: 60, rows: 12});
	const config = {from: "me@example.com", smtp: null, imap: null};
	const session = await openApp(await FakeIMAPStore.start(), config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const press = (keys: string) => type(terminal, session.term, keys);
	try {
		await new Promise((resolve) => setTimeout(resolve, 300));
		await press("c");
		await press("\t\t\t");
		await press("a".repeat(80));
		const document = session.term.document as any;
		const editor = document.querySelector(".editor").getBoundingClientRect();
		const line = document.querySelector(".text > div").getBoundingClientRect();
		expect(line.right).toBeLessThanOrEqual(editor.right);
		expect(line.height).toBeGreaterThan(CELL.height);
		await press("\x10");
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

test("Enter continues a list, Tab and Shift+Tab nest it, and Enter on an empty item ends it", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 12});
	const config = {from: "me@example.com", smtp: null, imap: null};
	const session = await openApp(await FakeIMAPStore.start(), config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const press = (keys: string) => type(terminal, session.term, keys);
	try {
		await new Promise((resolve) => setTimeout(resolve, 300));
		await press("c");
		await press("\t\t\t");
		for (const key of ["- [x] one", "\r", "two", "\r", "\t", "three", "\r"]) {
			await press(key);
		}

		await press("\x1b[Z");
		await press("four");
		await press("\r");
		await press("\r");
		await press("end");
		const area =
			(session.term.document as any).querySelector(".editor content-area");
		expect(area.value).toBe(
			"- [x] one\n- [ ] two\n  - [ ] three\n- [ ] four\nend\n",
		);
	} finally {
		await session.term.dispose();
	}
});

test(
	"Tab into a reply's body puts the cursor above the quote, and back where it was after that",
	async () => {
		const terminal = new FakeTerminal({cols: 60, rows: 16});
		const config = {from: "me@example.com", smtp: null, imap: null};
		const store = await FakeIMAPStore.start();
		await writeDemo(store, Date.parse("2026-09-29T12:00:00Z"));
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const press = (keys: string) => type(terminal, session.term, keys);
		try {
			const document = session.term.document as any;
			const until = async (check: () => unknown) => {
				for (let i = 0; i < 400 && !check(); i++) {
					await new Promise((resolve) => setTimeout(resolve, 10));
				}
			};
			await until(() => document.querySelector(".row"));
			await press("\r");
			await until(() => document.querySelector(".email.active mail-view"));
			await press("r");
			await until(() => document.querySelector(".editor content-area"));
			const area = document.querySelector(".editor content-area");
			await until(() => document.activeElement?.className === "text");
			expect(area.value).toMatch(/^\n\nOn .+ wrote:\n>/);
			await press("\x1b[Z");
			await press("\x1b[Z");
			await press("\t");
			await press("\t");
			expect(area.getSelectionRange().start).toBe(0);
			await press("Hello there");
			expect(area.value).toMatch(/^Hello there\n\nOn /);
			area.setSelectionRange(5, 5);
			await new Promise((resolve) => setTimeout(resolve, 50));
			await press("\x1b[Z");
			await press("\x1b[Z");
			await press("\t");
			await press("\t");
			await press(",");
			expect(area.value).toMatch(/^Hello, there\n\nOn /);
		} finally {
			await session.term.dispose();
		}
	},
	20000,
);
