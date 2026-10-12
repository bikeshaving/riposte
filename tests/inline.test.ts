import {deflateSync} from "node:zlib";

import {expect, test} from "@b9g/libuild/test";

import {findPart, mailPolicy} from "../src/inline.ts";
import {readMessage} from "../src/message.ts";
import {openPager} from "../src/view.tsx";
import {CELL, FakeTerminal, frame} from "./terminal.ts";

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

test("the mail policy allows remote images only when asked", () => {
	expect(mailPolicy()).toBe("default-src 'none'; img-src cid: data:");
	expect(mailPolicy(true)).toContain("https:");
});

test("a cid: image draws and a remote one is blocked", async () => {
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

		const violation = new Promise<string>((resolve) => {
			image.addEventListener("securitypolicyviolation", (event: any) =>
				resolve(event.blockedURI),
			);
		});
		image.src = "https://example.com/pixel.png";
		await frame(session.term);
		expect(await violation).toContain("example.com");
	} finally {
		await session.term.dispose();
	}
});
