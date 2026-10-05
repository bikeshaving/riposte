import {mkdir, mkdtemp, readdir, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {LocalStore} from "../src/mailbox.ts";

function message(subject: string, date: string): Uint8Array {
	return new TextEncoder().encode(
		`From: Ada <ada@example.com>\r\nSubject: ${subject}\r\nDate: ${date}\r\n\r\nbody\r\n`,
	);
}

async function temporary(): Promise<string> {
	return mkdtemp(join(tmpdir(), "riposte-test-"));
}

test("a Maildir and its subfolders are found", async () => {
	const root = await temporary();
	const store = new LocalStore(root);
	await store.saveTo(".", message("hello", "Tue, 1 Sep 2026 10:00:00 +0000"));
	await store.saveTo("Sent", message("sent", "Tue, 1 Sep 2026 11:00:00 +0000"));
	await mkdir(join(root, "empty"));
	const folders = await store.folders();
	expect(folders.map((folder) => folder.name)).toEqual(["Inbox", "Sent"]);
});

test("a folder of .eml files is a mailbox", async () => {
	const root = await temporary();
	await writeFile(
		join(root, "a.eml"),
		message("first", "Tue, 1 Sep 2026 10:00:00 +0000"),
	);
	await writeFile(
		join(root, "b.eml"),
		message("second", "Wed, 2 Sep 2026 10:00:00 +0000"),
	);
	const store = new LocalStore(root);
	const [inbox] = await store.folders();
	const list = await store.list(inbox);
	expect(list.map((summary) => summary.subject)).toEqual(["second", "first"]);
	expect(list.every((summary) => summary.seen)).toBe(true);
});

test("unread mail is in new/ and moves to cur/ when seen", async () => {
	const root = await temporary();
	const store = new LocalStore(root);
	await store.saveTo(".", message("unread", "Tue, 1 Sep 2026 10:00:00 +0000"), {
		seen: false,
	});
	const [inbox] = await store.folders();
	const [summary] = await store.list(inbox);
	expect(summary.seen).toBe(false);
	expect(summary.from).toBe("Ada");
	const id = await store.setSeen(summary.id, true);
	expect(id).toMatch(/[\\/]cur[\\/][^\\/]+:2,S$/);
	expect(await readdir(join(root, "new"))).toEqual([]);
	const [again] = await store.list(inbox);
	expect(again.seen).toBe(true);
	expect(new TextDecoder().decode(await store.read(again.id))).toContain(
		"unread",
	);
});

test("local mail can be marked unread, archived and trashed", async () => {
	const root = await temporary();
	const store = new LocalStore(root);
	await store.saveTo(".", message("first", "Tue, 1 Sep 2026 10:00:00 +0000"));
	await store.saveTo(".", message("second", "Wed, 2 Sep 2026 10:00:00 +0000"));
	const [inbox] = await store.folders();
	const [second, first] = await store.list(inbox);
	const unread = await store.setSeen(second.id, false);
	expect((await store.list(inbox))[0].seen).toBe(false);
	await store.move(unread, "archive");
	await store.move(first.id, "trash");
	expect(await store.list(inbox)).toEqual([]);
	const folders = await store.folders();
	expect(folders.map((folder) => [folder.name, folder.role])).toEqual([
		["Inbox", "inbox"],
		["Archive", "archive"],
		["Trash", "trash"],
	]);
	const archive = folders[1];
	expect((await store.list(archive))[0].subject).toBe("second");
	await store.save(
		"drafts",
		message("draft", "Thu, 3 Sep 2026 10:00:00 +0000"),
	);
	expect((await store.folders()).map((folder) => folder.name)).toContain(
		"Drafts",
	);
});

test("saving a draft again with the same Message-ID keeps one copy", async () => {
	const root = await temporary();
	const store = new LocalStore(root);
	const draft = (body: string) =>
		new TextEncoder().encode(
			`From: you@example.com\r\nMessage-ID: <d1@example.com>\r\nSubject: Hi\r\n\r\n${body}\r\n`,
		);
	await store.save("drafts", draft("one"), "<d1@example.com>");
	await store.save("drafts", draft("two"), "<d1@example.com>");
	const kept = await store.save("drafts", draft("three"), "<d1@example.com>");
	await store.save(
		"drafts",
		new TextEncoder().encode(
			"From: you@example.com\r\nMessage-ID: <other@example.com>\r\nSubject: Other\r\n\r\nx\r\n",
		),
		"<other@example.com>",
	);
	const [drafts] = (await store.folders()).filter((f) => f.role === "drafts");
	const list = await store.list(drafts);
	expect(list.length).toBe(2);
	expect(list.map((summary) => summary.id)).toContain(kept);
});

test("saved drafts are marked as drafts, other mail isn't", async () => {
	const root = await temporary();
	const store = new LocalStore(root);
	await store.save(
		"drafts",
		message("A draft", "Wed, 30 Sep 2026 10:00:00 +0000"),
	);
	await store.save(
		"sent",
		message("Sent one", "Wed, 30 Sep 2026 11:00:00 +0000"),
	);
	const folders = await store.folders();
	const drafts = folders.find((f) => f.role === "drafts")!;
	const sent = folders.find((f) => f.role === "sent")!;
	expect((await store.list(drafts)).map((s) => [s.subject, s.draft])).toEqual([
		["A draft", true],
	]);
	expect((await store.list(sent)).map((s) => s.draft)).toEqual([false]);
});
