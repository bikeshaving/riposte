import {readdir, readFile} from "node:fs/promises";

import {expect, test} from "@b9g/libuild/test";
import {TermDOM} from "@b9g/termdom";

import {FakeIMAPStore, writeDemo} from "../src/demo.ts";
import {readMessage} from "../src/message.ts";
import {type ParserWindow, prepare} from "../src/render.tsx";
import {openPager} from "../src/view.tsx";
import {CELL, FakeTerminal, frame} from "./terminal.ts";

const root = new URL("../fixtures/", import.meta.url);

const files = [
	...(await readdir(root)).filter((name) => name.endsWith(".html")),
	...(await readdir(new URL("eml/", root))).map((name) => `eml/${name}`),
	...(await readdir(new URL("mail/", root)))
		.filter((name) => name.endsWith(".eml"))
		.map((name) => `mail/${name}`),
];

for (const file of files) {
	test(`${file} opens in the message view`, async () => {
		const message = await readMessage(await readFile(new URL(file, root)));
		const terminal = new FakeTerminal({cols: 100, rows: 30});
		const session = await openPager(message, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		try {
			await frame(session.term);
			const document = session.term.document as any;
			const shadow = document.querySelector("mail-view").shadowRoot;
			expect(shadow.querySelector("mail-body").textContent.trim().length)
				.toBeGreaterThan(0);
			expect(shadow.querySelector("script")).toBe(null);
			const scroller = document.querySelector(".scroller");
			const body = shadow.querySelector("mail-body");
			if (body.getBoundingClientRect().height > scroller.clientHeight) {
				expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
			}
		} finally {
			await session.term.dispose();
		}
	});
}

test("the fixture module lists the fixtures on disk", async () => {
	const {fixtureModule, target} = await import("../scripts/fixtures.ts");
	expect(await readFile(target, "utf8")).toBe(await fixtureModule());
});

test("the fake server holds the demo, and keeps UTF-8 intact", async () => {
	const store = await FakeIMAPStore.start();
	try {
		await writeDemo(store, Date.parse("2026-09-29T12:00:00Z"), {ada: true});
		const folders = await store.folders();
		expect(folders.map((folder) => folder.role).filter(Boolean).sort())
			.toEqual(["archive", "drafts", "inbox", "junk", "sent", "trash"]);
		const inbox = folders.find((folder) => folder.role === "inbox")!;
		expect((await store.list(inbox)).length).toBeGreaterThan(20);
		const id = await store.saveTo(
			".",
			new TextEncoder().encode(
				"From: a@example.com\r\nSubject: Café\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\nNaïve café — ✓\r\n",
			),
		);
		const message = await readMessage(await store.read(id));
		expect(message.text.trim()).toBe("Naïve café — ✓");
	} finally {
		await store.close();
	}
});

const wild = new URL("../fixtures/wild/", import.meta.url);
const mail = new URL("../fixtures/mail/", import.meta.url);

test("Ada's demo files her mail, spam and replies in the right folders", async () => {
	const store = await FakeIMAPStore.start();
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
	await store.close();
});

test("Ada's demo can be set in 1843", async () => {
	const store = await FakeIMAPStore.start();
	await writeDemo(store, Date.parse("2026-10-05T12:00:00Z"), {
		ada: true,
		year: 1843,
	});
	for (const folder of await store.folders()) {
		for (const message of await store.list(folder)) {
			expect(message.date!.getFullYear()).toBeLessThanOrEqual(1843);
		}
	}

	await store.close();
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

test("the mail fixtures load nothing remote, and name nobody real", async () => {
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
	expect(files).toEqual(
		expect.arrayContaining(listed.map((entry) => entry.file)),
	);
	for (const file of files) {
		const raw = await readFile(new URL(file, mail));
		expect(raw.toString("latin1")).not.toMatch(/brian|kimpossible|@gmail/i);
		const message = await readMessage(raw);
		const {blocked} = prepare(window, message.html);
		expect({file, blocked: blocked.length}).toEqual({file, blocked: 0});
	}
});
