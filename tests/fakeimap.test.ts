import {expect, test} from "@b9g/libuild/test";

import {writeDemo} from "../src/demo.ts";
import {FakeIMAPStore} from "../src/fakeimap.ts";
import {readMessage} from "../src/message.ts";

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
