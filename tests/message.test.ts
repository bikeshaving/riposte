import {expect, test} from "@b9g/libuild/test";

import {readFixture} from "../src/fixtures.ts";
import {htmlFromText, readMessage} from "../src/message.ts";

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
