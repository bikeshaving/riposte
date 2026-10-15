import {mkdtemp, readdir, readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import {TermDOM} from "@b9g/termdom";

import {writeDemo} from "../src/demo.ts";
import {LocalStore} from "../src/mailbox.ts";
import {readMessage} from "../src/message.ts";
import {type ParserWindow, prepare} from "../src/render.ts";
import {FakeTerminal} from "./terminal.ts";

const wild = new URL("../fixtures/wild/", import.meta.url);
const mail = new URL("../fixtures/mail/", import.meta.url);

test("Ada's demo files her mail, spam and replies in the right folders", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-ada-"));
	const store = new LocalStore(root);
	await writeDemo(store, Date.parse("2026-10-05T12:00:00Z"), {ada: true});
	const folders = await store.folders();
	const count = async (role: string) => {
		const folder = folders.find((f) => f.role === role);
		return folder ? (await store.list(folder)).length : 0;
	};
	expect(await count("inbox")).toBeGreaterThan(50);
	expect(await count("junk")).toBe(5);
	expect(await count("sent")).toBeGreaterThan(10);
	const inbox = folders.find((f) => f.role === "inbox")!;
	const sent = folders.find((f) => f.role === "sent")!;
	const replies = await store.list(sent);
	const raw = new TextDecoder().decode(await store.read(replies[0].id));
	expect(raw).toMatch(/^References: <[^>]+>/m);
	const answered = (await store.list(inbox)).find((m) =>
		m.subject === "Does the engine originate nothing?",
	);
	expect(answered?.seen).toBe(true);
});

test("Ada's demo can be set in 1843", async () => {
	const store = new LocalStore(await mkdtemp(join(tmpdir(), "riposte-ada-")));
	await writeDemo(store, Date.parse("2026-10-05T12:00:00Z"), {
		ada: true,
		year: 1843,
	});
	for (const folder of await store.folders()) {
		for (const message of await store.list(folder)) {
			expect(message.date!.getFullYear()).toBeLessThanOrEqual(1843);
		}
	}
});

test("the wild emails load nothing remote and name nobody real", async () => {
	const term = new TermDOM({
		transport: new FakeTerminal().transport,
		cellSize: {width: 8, height: 16},
	});
	const window = term.window as unknown as ParserWindow;
	const files = (await readdir(wild)).filter((name) => name.endsWith(".html"));
	expect(files.length).toBeGreaterThan(35);
	for (const file of files) {
		const html = await readFile(new URL(file, wild), "utf8");
		const {document, blocked} = prepare(window, html);
		expect({file, blocked: blocked.length}).toEqual({file, blocked: 0});
		expect(document.body.textContent.trim().length).toBeGreaterThan(0);
		expect(html).not.toMatch(/brian|kimpossible|@gmail/i);
	}
});

test("the mail fixtures load nothing remote, name nobody real, and are all in the demo", async () => {
	const term = new TermDOM({
		transport: new FakeTerminal().transport,
		cellSize: {width: 8, height: 16},
	});
	const window = term.window as unknown as ParserWindow;
	const files = (await readdir(mail)).filter((name) => name.endsWith(".eml"));
	const listed = JSON.parse(
		await readFile(
			new URL("../fixtures/demo/mail.json", import.meta.url),
			"utf8",
		),
	) as Array<{file: string}>;
	expect(listed.map((entry) => entry.file).sort()).toEqual(files.sort());
	for (const file of files) {
		const raw = await readFile(new URL(file, mail));
		expect(raw.toString("latin1")).not.toMatch(/brian|kimpossible|@gmail/i);
		const message = await readMessage(raw);
		const {blocked} = prepare(window, message.html);
		expect({file, blocked: blocked.length}).toEqual({file, blocked: 0});
	}
});
