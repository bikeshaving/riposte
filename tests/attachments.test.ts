import {mkdir, mkdtemp, readFile, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import MailComposer from "nodemailer/lib/mail-composer";

import {
	completePath,
	formatSize,
	freePath,
	isRisky,
	readAttachment,
	safeName,
	saveAttachment,
	tildePath,
} from "../src/attachments.ts";
import {readMessage} from "../src/message.ts";

test("attachments are listed, but images the HTML uses and calendar copies aren't", async () => {
	const raw = await new MailComposer({
		from: "ada@example.com",
		to: "bob@example.com",
		subject: "Files",
		html: '<p>Hi</p><img src="cid:logo@example">',
		attachments: [
			{
				filename: "notes.pdf",
				content: Buffer.from("%PDF-1.4"),
				contentType: "application/pdf",
			},
			{filename: "logo.png", content: Buffer.from("png"), cid: "logo@example"},
			{content: Buffer.from("raw"), contentType: "application/octet-stream"},
		],
		icalEvent: {
			method: "REQUEST",
			content: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n",
		},
	}).compile().build();
	const message = await readMessage(raw);
	expect(
		message.attachments!.map((each) => [
			safeName(each),
			each.mimeType,
			each.size,
		]),
	)
		.toEqual([
			["notes.pdf", "application/pdf", 8],
			["attachment-3", "application/octet-stream", 3],
			["invite.ics", "application/ics", 30],
		]);
});

test("names are made safe for the file system", () => {
	const name = (filename: string, mimeType = "application/pdf") =>
		safeName({filename, mimeType});
	expect(name("../../etc/passwd")).toBe("_.._etc_passwd");
	expect(name(".hidden")).toBe("hidden");
	expect(name("report?.pdf. ")).toBe("report.pdf");
	expect(name("a\u0000b:c")).toBe("a_b_c");
	expect(name("")).toBe("attachment.pdf");
	expect(name("", "text/rfc822-headers")).toBe("original-headers.txt");
	expect(isRisky("Invoice.PDF.command")).toBe(true);
	expect(isRisky("setup.pkg")).toBe(true);
	expect(isRisky("notes.pdf")).toBe(false);
});

test("sizes read like Finder's", () => {
	expect(formatSize(406)).toBe("406 B");
	expect(formatSize(1_200)).toBe("1.2 KB");
	expect(formatSize(120_400)).toBe("120 KB");
	expect(formatSize(2_100_000)).toBe("2.1 MB");
});

test("saving never replaces a file that is already there", async () => {
	const directory = await mkdtemp(join(tmpdir(), "riposte-save-"));
	await writeFile(join(directory, "notes.pdf"), "old");
	expect(freePath(directory, "notes.pdf")).toBe(
		join(directory, "notes (1).pdf"),
	);
	const attachment = {
		filename: "notes.pdf",
		mimeType: "application/pdf",
		size: 3,
		content: new TextEncoder().encode("new"),
	};
	const first = await saveAttachment(attachment, directory);
	const second = await saveAttachment(attachment, directory);
	expect(first).toBe(join(directory, "notes (1).pdf"));
	expect(second).toBe(join(directory, "notes (2).pdf"));
	expect(await readFile(join(directory, "notes.pdf"), "utf8")).toBe("old");
	expect(await readFile(first, "utf8")).toBe("new");
	expect(tildePath("/home/ada/Downloads/x", "/home/ada")).toBe("~/Downloads/x");
});

test("a typed path completes to files and folders, and a file is read with its type", async () => {
	const home = await mkdtemp(join(tmpdir(), "riposte-attach-"));
	await mkdir(join(home, "Documents"));
	await writeFile(join(home, "Documents", "report.pdf"), "%PDF");
	await writeFile(join(home, "draft.txt"), "words");
	await writeFile(join(home, ".hidden"), "");
	expect((await completePath("~/", home)).map((choice) => choice.path))
		.toEqual(["~/Documents/", "~/draft.txt"]);
	expect((await completePath("~/d", home)).map((choice) => choice.name))
		.toEqual(["Documents", "draft.txt"]);
	expect((await completePath("~/.", home)).map((choice) => choice.name))
		.toEqual([".hidden"]);
	expect(await completePath("~/Nowhere/", home)).toEqual([]);
	expect(await completePath("report", home)).toEqual([]);

	const file = await readAttachment("~/Documents/report.pdf", home);
	expect([file.filename, file.mimeType, file.size])
		.toEqual(["report.pdf", "application/pdf", 4]);
	await expect(readAttachment("~/missing.txt", home)).rejects.toThrow(
		"No file at ~/missing.txt",
	);
	await expect(readAttachment("~/Documents", home)).rejects.toThrow(
		"~/Documents is a folder, not a file",
	);
});
