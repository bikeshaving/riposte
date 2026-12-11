import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import {SMTPServer} from "smtp-server";

import {type Config, readOutbox} from "../src/config.ts";
import {FakeIMAPStore} from "../src/fakeimap.ts";
import {createOutbox} from "../src/outbox.ts";
import {emptyDraft} from "../src/outgoing.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

test("an email left waiting by the last run goes to Drafts, not out", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-leftovers-"));
	const statePath = join(root, "riposte.db");
	const earlier =
		createOutbox({path: statePath, send: () => Promise.resolve()});
	earlier.add(
		{
			raw: new TextEncoder().encode(
				"From: Ada Lovelace <ada@example.com>\r\nTo: charles@example.com\r\nSubject: Left behind\r\nMessage-ID: <left@example.com>\r\nDate: Mon, 7 Dec 2026 09:00:00 +0000\r\n\r\nHello.\r\n",
			),
			from: "ada@example.com",
			recipients: ["charles@example.com"],
			messageId: "<left@example.com>",
		},
		{...emptyDraft(), to: "charles@example.com", subject: "Left behind"},
		60,
	);
	for (let i = 0; i < 200 && !(await readOutbox(statePath)).length; i++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	earlier.dispose();
	expect((await readOutbox(statePath)).length).toBe(1);

	const delivered: string[] = [];
	const server = new SMTPServer({
		secure: false,
		disableReverseLookup: true,
		closeTimeout: 100,
		authOptional: true,
		disabledCommands: ["STARTTLS"],
		onData(stream, _session, callback) {
			const chunks: Buffer[] = [];
			stream.on("data", (chunk: Buffer) => chunks.push(chunk));
			stream.on("end", () => {
				delivered.push(Buffer.concat(chunks).toString());
				callback();
			});
		},
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.server.address() as {port: number}).port;
	const store = await FakeIMAPStore.start();
	const config: Config = {
		from: "Ada Lovelace <ada@example.com>",
		smtp: {host: "127.0.0.1", port, secure: false},
		imap: null,
		statePath,
	};
	const terminal = new FakeTerminal({cols: 100, rows: 30});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const notice = () => document.querySelector(".notice")?.textContent ?? "";
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 300 && !(await check()); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(Boolean(await check())).toBe(true);
	};

	try {
		await until(() => notice() === "Unsent email moved to Drafts.");
		await until(async () => !(await readOutbox(statePath)).length);
		await type(terminal, session.term, "gd");
		await until(() =>
			[...document.querySelectorAll(".row")].some((row: any) =>
				row.textContent.includes("Left behind")));
		expect(delivered).toEqual([]);
	} finally {
		terminal.send("\x11");
		await session.closed;
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});
