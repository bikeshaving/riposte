import {mkdtemp} from "node:fs/promises";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {type Config, readState} from "../src/config.ts";
import {FakeIMAPStore} from "../src/fakeimap.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
	"base64",
);

function email(
	subject: string,
	date: string,
	url: string,
	checked: boolean,
): string {
	return [
		...checked
			? [
				"Authentication-Results: mx.example.com; spf=pass smtp.mailfrom=shop.example; dkim=pass header.d=shop.example; dmarc=pass header.from=shop.example",
			]
			: [],
		"From: Shop <news@shop.example>",
		"To: ada@example.com",
		`Subject: ${subject}`,
		`Date: ${date}`,
		`Message-ID: <${subject.replace(/\W/g, "")}@shop.example>`,
		"MIME-Version: 1.0",
		"Content-Type: text/html; charset=utf-8",
		"",
		`<p>${subject}</p><img src="${url}" width="40" height="40" alt="">`,
		"",
	].join("\r\n");
}

test("images from an allowed sender load on their own, but only when the sender checks out", async () => {
	const hits: string[] = [];
	const server = createServer((request, response) => {
		hits.push(request.url ?? "");
		response.writeHead(200, {"content-type": "image/png"});
		response.end(PNG);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const base = `http://127.0.0.1:${(server.address() as {port: number}).port}`;
	const store = await FakeIMAPStore.start();
	await store.saveTo(
		".",
		new TextEncoder().encode(
			email(
				"Spoofed",
				"Mon, 2 Nov 2026 09:00:00 +0000",
				`${base}/c.png`,
				false,
			),
		),
		{seen: true},
	);
	await store.saveTo(
		".",
		new TextEncoder().encode(
			email(
				"Second sale",
				"Tue, 3 Nov 2026 09:00:00 +0000",
				`${base}/b.png`,
				true,
			),
		),
		{seen: true},
	);
	await store.saveTo(
		".",
		new TextEncoder().encode(
			email(
				"First sale",
				"Wed, 4 Nov 2026 09:00:00 +0000",
				`${base}/a.png`,
				true,
			),
		),
		{seen: true},
	);
	const root = await mkdtemp(join(tmpdir(), "riposte-allow-"));
	const config: Config = {
		from: "Ada Lovelace <ada@example.com>",
		smtp: null,
		imap: null,
		statePath: join(root, "riposte.db"),
	};
	const terminal = new FakeTerminal({cols: 100, rows: 30});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const status = () =>
		document.querySelector(".pager .status")?.textContent ?? "";
	const notice = () => document.querySelector(".notice")?.textContent ?? "";
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 300 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(Boolean(check())).toBe(true);
	};
	const openRow = async (subject: string) => {
		await until(() => document.querySelectorAll(".row").length === 3);
		const rows = Array.from(document.querySelectorAll(".row")) as any[];
		const index = rows.findIndex((row) => row.textContent.includes(subject));
		await press("gg");
		await press("j".repeat(index));
		await press("\r");
		await until(() => document.querySelector(".pager"));
	};
	const back = async () => {
		await press("q");
		await until(() => !document.querySelector(".pager"));
	};

	try {
		await openRow("First sale");
		await until(() => status().includes("1 image blocked"));
		expect(hits).toEqual([]);
		await press("I");
		await until(() => hits.includes("/a.png"));
		expect(notice()).toBe(
			"Images from news@shop.example will always show now. Press I to turn that off.",
		);
		expect((await readState(config.statePath!)).allowImages).toEqual([
			"news@shop.example",
		]);
		await back();

		await openRow("Second sale");
		await until(() => hits.includes("/b.png"));
		await until(() =>
			status().includes("Images on because you allowed news@shop.example"));
		await back();

		await openRow("Spoofed");
		await until(() => status().includes("1 image blocked"));
		expect(hits).not.toContain("/c.png");
		await press("I");
		await until(
			() =>
				notice() ===
				"Images from news@shop.example won't show on their own now.",
		);
		expect((await readState(config.statePath!)).allowImages).toEqual([]);
		await press("I");
		await until(() => notice().includes("can't confirm this email came from"));
		expect((await readState(config.statePath!)).allowImages).toEqual([]);
		expect(hits).not.toContain("/c.png");
	} finally {
		terminal.send("\x11");
		await session.closed;
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});
