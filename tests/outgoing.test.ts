import {expect, test} from "@b9g/libuild/test";

import {readMessage} from "../src/message.ts";
import {
	buildMessage,
	emptyDraft,
	forwardDraft,
	replyAllDraft,
	replyDraft,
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
	const draft = replyAllDraft({
		from: "Ada Lovelace <ada@example.com>",
		to: "You <you@example.com>, Charles <charles@example.com>",
		cc: "\"Babbage, C.\" <charles@example.com>, Mary <mary@example.com>",
		subject: "Engines",
		date: "Tue, 29 Sep 2026 10:00:00 +0000",
		html: "",
		text: "Hello",
		replyTo: "",
		messageId: "<m1@example.com>",
		references: "",
	}, "You <YOU@example.com>");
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

test("a draft keeps one Message-ID however often it is built", async () => {
	const draft = {...emptyDraft(), to: "ada@example.com", subject: "Hi"};
	const first = await buildMessage(draft, "You <you@example.com>");
	const second = await buildMessage(draft, "You <you@example.com>");
	expect(first.messageId).toMatch(/^<[0-9a-f-]+@example\.com>$/);
	expect(second.messageId).toBe(first.messageId);
	const parsed = await readMessage(second.raw);
	expect(parsed.messageId).toBe(first.messageId);
});
