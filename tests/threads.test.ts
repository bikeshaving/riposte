import {expect, test} from "@b9g/libuild/test";

import type {Summary} from "../src/store.ts";
import {buildThreads} from "../src/threads.ts";

let next = 0;

function mail(fields: Partial<Summary> & {day: number}): Summary {
	const {day, ...rest} = fields;
	return {
		id: `m${next++}`,
		from: "Someone",
		subject: "",
		date: new Date(Date.UTC(2026, 9, day)),
		seen: true,
		...rest,
	};
}

test("a reply to a sent email joins it, even with only In-Reply-To", () => {
	const asked = mail({day: 1, messageId: "<a@x>"});
	const answered = mail({day: 2, messageId: "<b@x>", inReplyTo: "<a@x>"});
	const back = mail({day: 3, messageId: "<c@x>", inReplyTo: "<B@X>"});
	const other = mail({day: 4, messageId: "<d@x>"});
	const threads = buildThreads([back, asked, other], [answered]);
	expect(threads.map((thread) => thread.messages)).toEqual([
		[other],
		[asked, answered, back],
	]);
	expect(threads[1].here).toEqual([back, asked]);
	expect(threads[1].latest).toBe(back);
});

test("References join replies whose parent never arrived", () => {
	const one = mail({day: 1, messageId: "<1@x>", references: ["<0@x>"]});
	const two = mail({
		day: 2,
		messageId: "<2@x>",
		inReplyTo: "<1.5@x>",
		references: ["<0@x>", "<1.5@x>"],
	});
	expect(buildThreads([one, two], []).length).toBe(1);
});

test("a server's thread id joins mail with no reply headers", () => {
	const one = mail({day: 1, messageId: "<1@x>", threadId: "77"});
	const two = mail({day: 2, messageId: "<2@x>", threadId: "77"});
	const three = mail({day: 3, messageId: "<3@x>", threadId: "78"});
	expect(buildThreads([one, two, three], []).map((t) => t.messages.length))
		.toEqual([1, 2]);
});

test("conversations without mail in this folder are left out, and copies count once", () => {
	const mine = mail({day: 1, messageId: "<1@x>"});
	const copy = {...mine, id: "copy"};
	const elsewhere = mail({day: 2, messageId: "<2@x>"});
	const threads = buildThreads([mine], [copy, elsewhere]);
	expect(threads.length).toBe(1);
	expect(threads[0].messages).toEqual([mine]);
});

test("a conversation with your reply sorts by your reply's date", () => {
	const old = mail({day: 1, messageId: "<1@x>"});
	const middle = mail({day: 5, messageId: "<2@x>"});
	const reply = mail({day: 9, messageId: "<3@x>", inReplyTo: "<1@x>"});
	expect(buildThreads([old, middle], [reply]).map((t) => t.here[0]))
		.toEqual([old, middle]);
});
