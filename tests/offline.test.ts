import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import {SMTPServer} from "smtp-server";

import type {Config} from "../src/config.ts";
import {writeDemo} from "../src/demo.ts";
import {LocalStore} from "../src/mailbox.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

test("the demo never sends mail, unsubscribes, checks a server or loads web images", async () => {
	const delivered: string[] = [];
	const server = new SMTPServer({
		secure: false,
		disableReverseLookup: true,
		closeTimeout: 100,
		authOptional: true,
		disabledCommands: ["STARTTLS"],
		onData(stream, _session, callback) {
			stream.on("data", () => undefined);
			stream.on("end", () => {
				delivered.push("mail");
				callback();
			});
		},
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.server.address() as {port: number}).port;
	const checked: string[] = [];
	const root = await mkdtemp(join(tmpdir(), "riposte-offline-"));
	const store = new LocalStore(root);
	await writeDemo(store, Date.parse("2026-09-29T12:00:00Z"));
	const config: Config = {
		from: "Ada Lovelace <ada@example.com>",
		smtp: {host: "127.0.0.1", port, secure: false},
		imap: null,
		statePath: null,
		sendDelay: 0,
		offline: true,
	};
	const terminal = new FakeTerminal({cols: 100, rows: 30});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
		sending: {
			check: (smtp) => {
				checked.push(smtp.host);
				return Promise.resolve();
			},
			storeSecret: () => Promise.resolve(),
		},
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const notice = () => document.querySelector(".notice")?.textContent ?? "";
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 300 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(Boolean(check())).toBe(true);
	};

	try {
		await until(() => document.querySelectorAll(".row").length === 10);
		await press("c");
		await until(() => document.querySelector(".compose"));
		await press("babbage@example.com\t");
		await press("\t");
		await press("Cards\t");
		await press("Sent from the demo.");
		await press("\x13");
		await until(() =>
			notice() === "The demo doesn't send mail. Use :w to save a draft.");
		await press("\x1b");
		await until(() => !document.querySelector(".compose"));

		await press("\x1b[F");
		await press("\r");
		await until(() => document.querySelector(".headers .list"));
		await press("X");
		await until(() => notice() === "The demo doesn't unsubscribe.");
		expect(document.querySelector(".prompt.confirm")).toBe(null);
		await press("i");
		await until(() =>
			notice() === "The demo doesn't load images from the web.");
		await press("q");

		await press(`:from server ada@example.com 127.0.0.1:${port} ada`);
		await press("\r");
		await until(() =>
			notice() === "The demo doesn't connect to mail servers.");
		expect(document.querySelector(".prompt")).toBe(null);

		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(delivered).toEqual([]);
		expect(checked).toEqual([]);
	} finally {
		terminal.send("\x11");
		await session.closed;
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});
