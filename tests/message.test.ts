import {createServer} from "node:http";
import {deflateSync} from "node:zlib";

import {expect, test} from "@b9g/libuild/test";

import {readFixture} from "../src/demo.ts";
import {
	findPart,
	htmlFromText,
	MAIL_POLICY,
	readMessage,
} from "../src/message.ts";
import {openPager} from "../src/view.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

function crc32(bytes: Uint8Array): number {
	let crc = ~0;
	for (const byte of bytes) {
		crc ^= byte;
		for (let i = 0; i < 8; i++) {
			crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
		}
	}

	return ~crc >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
	const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([length, body, crc]);
}

function redPNG(width: number, height: number): Buffer {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 2, 0, 0, 0], 8);
	const row = Buffer.from([0, ...Array(width).fill([255, 0, 0]).flat()]);
	const pixels = deflateSync(Buffer.concat(Array(height).fill(row)));
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", header),
		chunk("IDAT", pixels),
		chunk("IEND", new Uint8Array()),
	]);
}

function relatedEmail(html: string): Uint8Array {
	const png = redPNG(16, 16).toString("base64");
	return new TextEncoder().encode(
		[
			"From: Ada <ada@example.com>",
			"To: bob@example.com",
			"Subject: Logo",
			"MIME-Version: 1.0",
			"Content-Type: multipart/related; boundary=b",
			"",
			"--b",
			"Content-Type: text/html; charset=utf-8",
			"",
			html,
			"--b",
			"Content-Type: image/png",
			"Content-Transfer-Encoding: base64",
			"Content-ID: <logo.png@Mail.Example>",
			"Content-Disposition: inline",
			"",
			png,
			"--b--",
			"",
		].join("\r\n"),
	);
}

test("inline parts are kept by Content-ID", async () => {
	const message = await readMessage(relatedEmail("<p>Hi</p>"));
	expect(message.inline?.length).toBe(1);
	const [part] = message.inline!;
	expect(part.contentId).toBe("logo.png@Mail.Example");
	expect(part.mimeType).toBe("image/png");
	expect(findPart(message.inline!, "cid:logo.png%40Mail.Example")).toBe(part);
	expect(findPart(message.inline!, "cid:LOGO.png@mail.example")).toBe(part);
	expect(findPart(message.inline!, "cid:other@example")).toBe(undefined);
});

test("the mail policy allows only images", () => {
	expect(MAIL_POLICY).toBe(
		"default-src 'none'; img-src cid: data: http: https:",
	);
});

async function imageServer(): Promise<{
	url: string;
	hits: number;
	close(): Promise<void>;
}> {
	const png = redPNG(4, 4);
	const state = {hits: 0};
	const server = createServer((_, response) => {
		state.hits++;
		response.writeHead(200, {"content-type": "image/png"});
		response.end(png);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const {port} = server.address() as {port: number};
	return {
		url: `http://127.0.0.1:${port}`,
		get hits() {
			return state.hits;
		},
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}

test("a cid: image draws and a remote one is blocked", async () => {
	const server = await imageServer();
	const message = await readMessage(
		relatedEmail('<p>Hi</p><img src="cid:logo.png@Mail.Example" alt="logo">'),
	);
	const terminal = new FakeTerminal({cols: 40, rows: 12});
	const session = await openPager(message, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	try {
		const document = session.term.document as any;
		const image = await new Promise<any>((resolve, reject) => {
			const find = () => {
				const host =
					document.querySelector(".message-view, .mail") ?? document.body;
				const roots = [
					document,
					...Array.from(
						host.querySelectorAll("*") as Iterable<any>,
						(el: any) => el.shadowRoot,
					).filter(Boolean),
				];
				return roots
					.map((root: any) => root.querySelector("img"))
					.find(Boolean);
			};
			const started = Date.now();
			const poll = () => {
				const found = find();
				if (found?.complete && found.naturalWidth > 0) {
					resolve(found);
				} else if (Date.now() - started > 3000) {
					reject(new Error("the cid: image never loaded"));
				} else {
					setTimeout(poll, 20);
				}
			};
			poll();
		});
		expect(image.naturalWidth).toBeGreaterThan(0);

		const failed = new Promise<void>((resolve) => {
			image.addEventListener("error", () => resolve());
		});
		image.src = `${server.url}/pixel.png`;
		await failed;
		expect(server.hits).toBe(0);
	} finally {
		await session.term.dispose();
		await server.close();
	}
});

test("remote images stay off until i, without a request before", async () => {
	const server = await imageServer();
	const message = await readMessage(
		relatedEmail(`<p>Hi</p><img src="${server.url}/photo.png" alt="photo">`),
	);
	const terminal = new FakeTerminal({cols: 40, rows: 12});
	const session = await openPager(message, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const status = () => document.querySelector(".status").textContent;
	const until = async (check: () => boolean) => {
		for (let i = 0; i < 150 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		expect(check()).toBe(true);
	};
	try {
		await until(() => status().includes("1 image blocked · i shows them"));
		expect(server.hits).toBe(0);
		await type(terminal, session.term, "i");
		await until(() => server.hits === 1);
		await until(() => !status().includes("blocked"));
	} finally {
		await session.term.dispose();
		await server.close();
	}
});

const encoder = new TextEncoder();

test("a bare HTML part is read as HTML", async () => {
	const message = await readMessage(encoder.encode("\n  <p>Hello</p>"));
	expect(message.html).toBe("\n  <p>Hello</p>");
	expect(message.subject).toBe("");
});

test("a bare HTML part is decoded with its meta charset", async () => {
	const bytes = new Uint8Array([
		...encoder.encode('<meta charset="iso-8859-1"><p>caf'),
		0xe9,
		...encoder.encode("</p>"),
	]);
	const message = await readMessage(bytes);
	expect(message.html).toContain("café");
});

test("a UTF-8 byte order mark does not hide a bare HTML part", async () => {
	const bytes = new Uint8Array([
		0xef,
		0xbb,
		0xbf,
		...encoder.encode("<p>x</p>"),
	]);
	const message = await readMessage(bytes);
	expect(message.html).toBe("<p>x</p>");
});

test("a multipart message yields its headers and HTML part", async () => {
	const raw = [
		'From: "Ada Lovelace" <ada@example.com>',
		"To: bob@example.com, Carol <carol@example.com>",
		"Subject: =?UTF-8?Q?Caf=C3=A9_menu?=",
		"Date: Tue, 29 Sep 2026 10:00:00 +0000",
		"MIME-Version: 1.0",
		'Content-Type: multipart/alternative; boundary="b"',
		"",
		"--b",
		"Content-Type: text/plain; charset=utf-8",
		"",
		"Plain",
		"--b",
		"Content-Type: text/html; charset=utf-8",
		"",
		"<p>Rich</p>",
		"--b--",
		"",
	].join("\r\n");
	const message = await readMessage(encoder.encode(raw));
	expect(message.from).toBe("Ada Lovelace <ada@example.com>");
	expect(message.to).toBe("bob@example.com, Carol <carol@example.com>");
	expect(message.subject).toBe("Café menu");
	expect(message.html).toContain("<p>Rich</p>");
});

test("a plain-text message is shown as Markdown, with its HTML escaped", async () => {
	const raw =
		"Subject: hi\r\nContent-Type: text/plain\r\n\r\n<b>not bold</b>\r\n# Title\r\n";
	const message = await readMessage(encoder.encode(raw));
	expect(message.html).toContain("&lt;b&gt;not bold&lt;/b&gt;");
	expect(message.html).toContain("<h1>Title</h1>");
	expect(message.html.startsWith('<body class="riposte-markdown">')).toBe(true);
});

test("an encrypted email says so, and hides its control part", async () => {
	const message = await readMessage(
		await readFixture("mail/mime-pgp-encrypted.eml"),
	);
	expect(message.text).toBe("");
	expect(message.html).toContain("encrypted with PGP");
	expect((message.attachments ?? []).map((part) => part.filename))
		.toEqual(["encrypted.asc"]);
});

test("quoted lines in plain text keep their own depth", () => {
	const html = htmlFromText("hi\n> a\n>> b\n> c\nok").replace(/\n/g, "");
	expect(html).toContain(
		"<p>hi</p><blockquote><p>a</p><blockquote><p>b</p></blockquote><p>c</p></blockquote><p>ok</p>",
	);
	expect(htmlFromText("a < b\nnext")).toContain("<p>a &lt; b<br>next</p>");
	expect(htmlFromText("Ada \\<ada@example.com> wrote:")).toContain(
		'Ada &lt;<a href="mailto:ada@example.com">ada@example.com</a>&gt; wrote:',
	);
});
