import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {readOutbox} from "../src/config.ts";
import {createOutbox, type Waiting} from "../src/outbox.ts";
import {emptyDraft, type Outgoing} from "../src/outgoing.ts";

const outgoing = (subject: string): Outgoing => ({
	raw: new TextEncoder().encode(`Subject: ${subject}\r\n\r\nHello.\r\n`),
	from: "you@example.com",
	recipients: ["ada@example.com"],
	messageId: `<${subject}@example.com>`,
});

async function until(check: () => Promise<boolean>): Promise<void> {
	for (let i = 0; i < 200 && !(await check()); i++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}

	expect(await check()).toBe(true);
}

async function statePath(): Promise<string> {
	return join(await mkdtemp(join(tmpdir(), "riposte-outbox-")), "riposte.db");
}

test("an email still waiting when riposte stops isn't sent on the next start", async () => {
	const path = await statePath();
	const first = createOutbox({path, send: () => Promise.resolve()});
	const file = {
		filename: "dot.png",
		mimeType: "image/png",
		size: 3,
		content: new Uint8Array([0x89, 0, 0xff]),
	};
	first.add(
		outgoing("Left behind"),
		{...emptyDraft(), to: "ada", attachments: [file]},
		60,
	);
	await until(async () => (await readOutbox(path)).length === 1);
	first.dispose();

	const sent: Waiting[] = [];
	const second = createOutbox({
		path,
		send: (entry) => {
			sent.push(entry);
			return Promise.resolve();
		},
	});
	const found = await second.restore();
	expect(found.length).toBe(1);
	expect(new TextDecoder().decode(found[0].outgoing.raw))
		.toContain("Subject: Left behind");
	expect(found[0].draft.to).toBe("ada");
	expect(found[0].draft.attachments).toEqual([file]);
	expect(second.pending).toBe(0);
	await second.flush();
	expect(sent).toEqual([]);
	expect((await readOutbox(path)).length).toBe(1);

	second.release(found[0].id);
	await second.flush();
	expect(await readOutbox(path)).toEqual([]);
});

test("cancelling takes an email out of the outbox, and a failed send stays on disk without being resent", async () => {
	const path = await statePath();
	let fail = false;
	const outbox = createOutbox({
		path,
		send: () => fail ? Promise.reject(new Error("offline")) : Promise.resolve(),
	});
	const kept = outbox.add(outgoing("Kept"), emptyDraft(), 60);
	expect(outbox.pending).toBe(1);
	expect(outbox.cancel(kept.id)?.id).toBe(kept.id);
	expect(outbox.cancel(kept.id)).toBe(null);
	expect(outbox.pending).toBe(0);
	await outbox.flush();
	expect(await readOutbox(path)).toEqual([]);

	fail = true;
	outbox.add(outgoing("Offline"), emptyDraft(), 60);
	await outbox.flush();
	expect(outbox.pending).toBe(0);
	outbox.dispose();
	const subjects: string[] = [];
	const next = createOutbox({
		path,
		send: (entry) => {
			subjects.push(new TextDecoder().decode(entry.outgoing.raw));
			return Promise.resolve();
		},
	});
	const found = await next.restore();
	await next.flush();
	expect(subjects).toEqual([]);
	expect(found.length).toBe(1);
	expect(new TextDecoder().decode(found[0].outgoing.raw))
		.toContain("Subject: Offline");
});
