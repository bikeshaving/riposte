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
	await store.save(".", message("hello", "Tue, 1 Sep 2026 10:00:00 +0000"));
	await store.save("Sent", message("sent", "Tue, 1 Sep 2026 11:00:00 +0000"));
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
	await store.save(".", message("unread", "Tue, 1 Sep 2026 10:00:00 +0000"), {
		seen: false,
	});
	const [inbox] = await store.folders();
	const [summary] = await store.list(inbox);
	expect(summary.seen).toBe(false);
	expect(summary.from).toBe("Ada");
	const id = await store.markSeen(summary.id);
	expect(id).toMatch(/[\\/]cur[\\/][^\\/]+:2,S$/);
	expect(await readdir(join(root, "new"))).toEqual([]);
	const [again] = await store.list(inbox);
	expect(again.seen).toBe(true);
	expect(new TextDecoder().decode(await store.read(again.id))).toContain(
		"unread",
	);
});
