import {expect, test} from "@b9g/libuild/test";

import {createDraftBook} from "../src/drafts.ts";
import {emptyDraft} from "../src/outgoing.ts";
import type {Summary} from "../src/store.ts";

const summary = (
	id: string,
	messageId: string,
	inReplyTo: string,
	hour: number,
): Summary => ({
	id,
	from: "me",
	subject: "Re: Looms",
	date: new Date(2030, 0, 1, hour),
	seen: true,
	draft: true,
	messageId,
	inReplyTo,
	references: [inReplyTo],
});

test("a conversation's draft is found by any email it answers, newest first", () => {
	const book = createDraftBook();
	book.sync([
		summary("1", "<a@x>", "<loom-1@x>", 9),
		summary("2", "<b@x>", "<loom-2@x>", 10),
	]);
	expect(book.forConversation(["<loom-1@x>"])!.summary!.id).toBe("1");
	expect(book.forConversation(["<loom-1@x>", "<loom-2@x>"])!.summary!.id)
		.toBe("2");
	expect(book.forConversation(["<other@x>"])).toBe(null);
	expect(book.answers("<loom-2@x>")).toBe(true);
	expect(book.answers("<other@x>")).toBe(false);
});

test("copies of one draft are one entry, and a draft being written outlives a stale list", () => {
	const book = createDraftBook();
	book.sync([
		summary("1", "<a@x>", "<loom-1@x>", 9),
		summary("2", "<a@x>", "<loom-1@x>", 10),
	]);
	expect(book.entries.length).toBe(1);
	expect(book.entries[0].summary?.id).toBe("2");

	const draft = {
		...emptyDraft(),
		messageId: "<c@x>",
		inReplyTo: "<loom-3@x>",
		body: "Hi",
	};
	book.keep(draft);
	book.sync([summary("2", "<a@x>", "<loom-1@x>", 10)]);
	expect(book.forConversation(["<loom-3@x>"])?.draft).toBe(draft);

	book.settle(draft);
	book.sync([summary("2", "<a@x>", "<loom-1@x>", 10)]);
	expect(book.forConversation(["<loom-3@x>"])).toBe(null);
});

test("the text being written wins over the server's copy until it is saved", async () => {
	const book = createDraftBook();
	book.sync([summary("1", "<a@x>", "<loom-1@x>", 9)]);
	const entry = book.forConversation(["<loom-1@x>"])!;
	const loaded = await book.load(entry, async () =>
		({
			...emptyDraft(),
			messageId: "<a@x>",
			inReplyTo: "<loom-1@x>",
			body: "Old",
			saved: "1",
		}));
	loaded.body = "New";
	book.keep(loaded);
	book.sync([summary("2", "<a@x>", "<loom-1@x>", 8)]);
	expect((await book.load(book.find("<a@x>")!, async () => emptyDraft())).body)
		.toBe("New");

	book.forget("<a@x>");
	expect(book.forConversation(["<loom-1@x>"])).toBe(null);
});
