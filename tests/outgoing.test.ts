import {expect, test} from "@b9g/libuild/test";

import {readMessage} from "../src/message.ts";
import {
	buildMessage,
	draftFrom,
	emptyDraft,
	forwardDraft,
	renderMarkdown,
	replyAllDraft,
	replyDraft,
	splitChips,
} from "../src/outgoing.ts";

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
