import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import hoodiecrow from "hoodiecrow-imap";
import {SMTPServer} from "smtp-server";

import {readOutbox} from "../src/config.ts";
import {readMessage} from "../src/message.ts";
import {
	type AccountSettings,
	buildMessage,
	createOutbox,
	deliver,
	draftFrom,
	emptyDraft,
	explain,
	forwardDraft,
	messageHTML,
	type Outgoing,
	password,
	renderMarkdown,
	replyAllDraft,
	replyDraft,
	splitChips,
	verifyAccount,
	type Waiting,
} from "../src/sending.ts";

interface Received {
	from: string;
	to: string[];
	user: string;
	pass: string;
	data: string;
}

async function withServer(
	body: (port: number, received: Received[]) => Promise<void>,
): Promise<void> {
	const received: Received[] = [];
	let auth = {user: "", pass: ""};
	const server = new SMTPServer({
		secure: false,
		disableReverseLookup: true,
		authOptional: true,
		disabledCommands: ["STARTTLS"],
		onAuth(credentials, _session, callback) {
			auth = {
				user: credentials.username ?? "",
				pass: credentials.password ?? "",
			};
			callback(null, {user: credentials.username});
		},
		onData(stream, session, callback) {
			const chunks: Buffer[] = [];
			stream.on("data", (chunk: Buffer) => chunks.push(chunk));
			stream.on("end", () => {
				received.push({
					from: session.envelope.mailFrom
						? session.envelope.mailFrom.address
						: "",
					to: session.envelope.rcptTo.map((rcpt) => rcpt.address),
					...auth,
					data: Buffer.concat(chunks).toString(),
				});
				callback();
			});
		},
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.server.address() as {port: number}).port;
	try {
		await body(port, received);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

test("a password comes from a command", async () => {
	expect(await password("echo hunter2")).toBe("hunter2");
});

test("a message is delivered with its envelope and credentials", async () => {
	await withServer(async (port, received) => {
		const outgoing = await buildMessage({
			...emptyDraft(),
			to: "ada@example.com",
			cc: "grace@example.com",
			subject: "Hi",
			body: "Hello",
		}, "Me <me@example.com>");
		await deliver({
			host: "127.0.0.1",
			port,
			secure: false,
			user: "me",
			passwordCommand: "echo secret",
		}, outgoing);
		expect(received.length).toBe(1);
		expect(received[0].from).toBe("me@example.com");
		expect(received[0].to).toEqual(["ada@example.com", "grace@example.com"]);
		expect(received[0].user).toBe("me");
		expect(received[0].pass).toBe("secret");
		expect(received[0].data).toContain("Subject: Hi");
	});
});

test("a refused connection is an error", async () => {
	const outgoing = await buildMessage({
		...emptyDraft(),
		to: "a@example.com",
	}, "me@example.com");
	await expect(
		deliver({host: "127.0.0.1", port: 1, secure: false}, outgoing),
	).rejects.toThrow();
});

test("a failing password command says why", async () => {
	const failing = process.platform === "win32"
		? "echo no such item 1>&2 & exit 44"
		: "echo 'no such item' >&2; exit 44";
	await expect(password(failing)).rejects.toThrow("no such item");
	await expect(password("exit 3")).rejects.toThrow("exit 3");
});

test("a password command that never finishes fails instead of hanging", async () => {
	const started = Date.now();
	const slow = process.platform === "win32"
		? "ping -n 120 127.0.0.1 > nul"
		: "sleep 120";
	await expect(password(slow, 200)).rejects.toThrow();
	expect(Date.now() - started).toBeLessThan(5_000);
});

const original = {
	from: "Ada <ada@example.com>",
	to: "you@example.com",
	cc: "",
	subject: "Engines",
	date: "Tue, 29 Sep 2026 10:00:00 +0000",
	html: "",
	text: "Line one\n\nLine two\n",
	replyTo: "",
	messageId: "<one@example.com>",
	references: "<zero@example.com>",
};

test("a reply quotes the message and threads it", () => {
	const draft = replyDraft(original);
	expect(draft.to).toBe("Ada <ada@example.com>");
	expect(draft.subject).toBe("Re: Engines");
	expect(draft.body).toContain("> Line one\n>\n> Line two");
	expect(draft.body.startsWith("\n\nOn ")).toBe(true);
	expect(draft.inReplyTo).toBe("<one@example.com>");
	expect(draft.references).toBe("<zero@example.com> <one@example.com>");
	expect(replyDraft({...original, subject: "RE: Engines"}).subject).toBe(
		"RE: Engines",
	);
	expect(replyDraft({...original, replyTo: "list@example.com"}).to).toBe(
		"list@example.com",
	);
});

test("a draft becomes multipart/alternative with Markdown as the text", async () => {
	const draft = {
		...emptyDraft(),
		to: "Ada <ada@example.com>",
		cc: "grace@example.com",
		subject: "Hi",
		body: "# Hello\n\nSome *emphasis*.\n",
	};
	const outgoing = await buildMessage(draft, "Me <me@example.com>");
	expect(outgoing.from).toBe("me@example.com");
	expect(outgoing.recipients).toEqual(["ada@example.com", "grace@example.com"]);
	const raw = new TextDecoder().decode(outgoing.raw);
	expect(raw).toMatch(/Content-Type: multipart\/alternative/);
	const message = await readMessage(outgoing.raw);
	expect(message.text.trimEnd()).toBe(draft.body.trimEnd());
	expect(message.html).toContain("<h1>Hello</h1>");
	expect(message.html).toContain("<em>emphasis</em>");
	expect(message.subject).toBe("Hi");
});

test("reply all keeps everyone except me, once each", () => {
	const draft = replyAllDraft(
		{
			from: "Ada Lovelace <ada@example.com>",
			to: "You <you@example.com>, Charles <charles@example.com>",
			cc: "\"Babbage, C.\" <charles@example.com>, Mary <mary@example.com>, me@alias.org",
			subject: "Engines",
			date: "Tue, 29 Sep 2026 10:00:00 +0000",
			html: "",
			text: "Hello",
			replyTo: "",
			messageId: "<m1@example.com>",
			references: "",
		},
		["You <YOU@example.com>", "Me <me@alias.org>"],
	);
	expect(draft.to).toBe("Ada Lovelace <ada@example.com>");
	expect(draft.cc).toBe(
		"Charles <charles@example.com>, Mary <mary@example.com>",
	);
	expect(draft.subject).toBe("Re: Engines");
	expect(draft.inReplyTo).toBe("<m1@example.com>");
});

test("a forward carries the original's headers and text", () => {
	const draft = forwardDraft({
		from: "Ada Lovelace <ada@example.com>",
		to: "You <you@example.com>",
		cc: "",
		subject: "Engines",
		date: "Tue, 29 Sep 2026 10:00:00 +0000",
		html: "",
		text: "The engine weaves.",
		replyTo: "",
		messageId: "<m1@example.com>",
		references: "",
	});
	expect(draft.to).toBe("");
	expect(draft.subject).toBe("Fwd: Engines");
	expect(draft.body).toContain("From: Ada Lovelace <ada@example.com>");
	expect(draft.body).toContain("Subject: Engines");
	expect(draft.body).toContain("The engine weaves.");
	expect(draft.inReplyTo).toBe("");
});

test("attachments go out with an email, come back with its draft, and follow a forward", async () => {
	const file = {
		filename: "notes.txt",
		mimeType: "text/plain",
		size: 5,
		content: new TextEncoder().encode("hello"),
	};
	const picture = {
		filename: "dot.png",
		mimeType: "image/png",
		size: 4,
		content: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
	};
	const draft = {
		...emptyDraft(),
		to: "ada@example.com",
		subject: "Files",
		body: "Here they are.\n",
		attachments: [file, picture],
	};
	const outgoing = await buildMessage(draft, "Me <me@example.com>");
	const message = await readMessage(outgoing.raw);
	expect(message.text.trimEnd()).toBe("Here they are.");
	expect(
		message.attachments!.map(({filename, mimeType, content}) =>
			[filename, mimeType, [...content]]),
	).toEqual([
		["notes.txt", "text/plain", [...file.content]],
		["dot.png", "image/png", [...picture.content]],
	]);
	const reopened = draftFrom(message, "id");
	expect(reopened.attachments!.map((each) => each.filename))
		.toEqual(["notes.txt", "dot.png"]);
	const again = await readMessage(
		(await buildMessage(reopened, "Me <me@example.com>")).raw,
	);
	expect(again.attachments!.map((each) => each.size)).toEqual([5, 4]);
	expect(forwardDraft(message).attachments!.map((each) => each.filename))
		.toEqual(["notes.txt", "dot.png"]);
});

test("a draft keeps one Message-ID however often it is built", async () => {
	const draft = {...emptyDraft(), to: "ada@example.com", subject: "Hi"};
	const first = await buildMessage(draft, "You <you@example.com>");
	const second = await buildMessage(draft, "You <you@example.com>");
	expect(first.messageId).toMatch(/^<[0-9a-f-]+@example\.com>$/);
	expect(second.messageId).toBe(first.messageId);
	const parsed = await readMessage(second.raw);
	expect(parsed.messageId).toBe(first.messageId);
});

test("Bcc reaches its people, stays out of the delivered email and stays in the kept copy", async () => {
	const draft = {
		...emptyDraft(),
		to: "ada@example.com",
		bcc: "Mary <mary@example.com>",
		subject: "Hi",
	};
	const outgoing = await buildMessage(draft, "You <you@example.com>");
	expect(outgoing.recipients).toEqual(["ada@example.com", "mary@example.com"]);
	expect(Buffer.from(outgoing.raw).toString()).not.toMatch(/mary/i);
	const kept = await readMessage(outgoing.copy!);
	expect(kept.bcc).toBe("Mary <mary@example.com>");
	expect(draftFrom(kept, "id").bcc).toBe("Mary <mary@example.com>");
	const plain = await buildMessage({
		...emptyDraft(),
		to: "ada@example.com",
	}, "You <you@example.com>");
	expect(plain.copy).toBe(undefined);
});

test("tasks, tables and footnotes render for mail clients", () => {
	const html = renderMarkdown(
		"- [ ] todo\n- [x] done\n\n| a | b |\n| - | -: |\n| 1 | 2 |\n\n" +
			"Note[^a] and [^none].\n\n[^a]: The *note*\n  goes on.\n",
	);
	expect(html).toContain("<li>☐ todo</li>");
	expect(html).toContain("<li>☑ done</li>");
	expect(html).not.toContain("<input");
	expect(html).toContain('<table style="border-collapse: collapse">');
	expect(html).toContain("padding: 4px 8px; text-align: right\">2</td>");
	expect(html).toContain("Note<sup>1</sup> and [^none].");
	expect(html).toContain("<li>The <em>note</em> goes on.</li></ol>");
});

test("an address in angle brackets keeps them in the HTML", () => {
	expect(renderMarkdown("Ada <ada@example.com> wrote:")).toBe(
		'<p>Ada &lt;<a href="mailto:ada@example.com">ada@example.com</a>&gt; wrote:</p>\n',
	);
	expect(renderMarkdown("See <https://example.com>.")).toBe(
		'<p>See <a href="https://example.com">https://example.com</a>.</p>\n',
	);
});

test("splitChips splits finished addresses from the one being typed", () => {
	expect(
		splitChips("Ada <ada@example.com>, \"Babbage, C\" <c@x.org>,bo"),
	).toEqual(
		{
			chips: ["Ada <ada@example.com>, ", "\"Babbage, C\" <c@x.org>,"],
			rest: "bo",
		},
	);
	expect(splitChips("")).toEqual({chips: [], rest: ""});
});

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

async function servers(): Promise<{
	imap: number;
	smtp: number;
	close(): Promise<void>;
}> {
	const imap = hoodiecrow({plugins: ["ID"], storage: {INBOX: {messages: []}}});
	await new Promise<void>((resolve) => imap.listen(0, "127.0.0.1", resolve));
	const smtp = new SMTPServer({
		secure: false,
		disableReverseLookup: true,
		disabledCommands: ["STARTTLS"],
		closeTimeout: 100,
		onAuth(auth, _session, callback) {
			if (auth.password === "testpass") {
				callback(null, {user: auth.username});
			} else {
				callback(new Error("Invalid credentials"));
			}
		},
	});
	await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
	return {
		imap: (imap.server ?? imap).address().port,
		smtp: (smtp.server.address() as {port: number}).port,
		close: async () => {
			await new Promise<void>((resolve) => imap.close(() => resolve()));
			await new Promise<void>((resolve) => smtp.close(() => resolve()));
		},
	};
}

function account(imap: number, smtp: number): AccountSettings {
	return {
		name: "Test Mail",
		imap: {host: "127.0.0.1", port: imap, secure: false, user: "testuser"},
		smtp: {host: "127.0.0.1", port: smtp, secure: false, user: "testuser"},
	};
}

test("a working account passes both checks", async () => {
	const {imap, smtp, close} = await servers();
	try {
		await verifyAccount(account(imap, smtp), "testpass");
	} finally {
		await close();
	}
});

test("a wrong password gets a plain explanation", async () => {
	const {imap, smtp, close} = await servers();
	try {
		await expect(verifyAccount(account(imap, smtp), "wrong")).rejects.toThrow(
			"Test Mail rejected the password. It has to be an app password, not your normal one.",
		);
	} finally {
		await close();
	}
});

test("an unreachable server says so", async () => {
	await expect(verifyAccount(account(1, 1), "testpass")).rejects.toThrow(
		"Couldn't connect to 127.0.0.1",
	);
	expect(explain({code: "ENOTFOUND"}, "Gmail", "imap.gmail.com")).toBe(
		"Couldn't find imap.gmail.com. Check your internet connection.",
	);
});

test("each line written stays a line in the email", () => {
	const html =
		messageHTML("Ada Lovelace\n12 St James's Square\n\nThanks,\nAda");
	expect(html).toContain("<p>Ada Lovelace<br>12 St James&#39;s Square</p>");
	expect(html).toContain("<p>Thanks,<br>Ada</p>");
});
