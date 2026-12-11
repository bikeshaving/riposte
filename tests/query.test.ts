import {expect, test} from "@b9g/libuild/test";

import {highlight, matches, parseQuery, queryTerms} from "../src/query.ts";

const email = {
	from: "Charles Babbage",
	subject: "The card reader jams",
	seen: false,
};

test("every word must appear in the sender or the subject", () => {
	expect(matches(parseQuery("babbage jams"), email)).toBe(true);
	expect(matches(parseQuery("BABBAGE"), email)).toBe(true);
	expect(matches(parseQuery("babbage loom"), email)).toBe(false);
});

test("from:, subject:, quoted phrases and is:unread narrow the match", () => {
	expect(matches(parseQuery("from:babbage"), email)).toBe(true);
	expect(matches(parseQuery("from:jams"), email)).toBe(false);
	expect(matches(parseQuery("subject:\"card reader\""), email)).toBe(true);
	expect(matches(parseQuery("\"reader card\""), email)).toBe(false);
	expect(matches(parseQuery("is:unread"), email)).toBe(true);
	expect(matches(parseQuery("is:read"), email)).toBe(false);
});

test("operators only the server understands match nothing locally", () => {
	const query = parseQuery("has:attachment babbage");
	expect(query.local).toBe(false);
	expect(matches(query, email)).toBe(false);
});

test("highlight marks each term, merging overlaps", () => {
	expect(highlight("The card reader", ["card", "ard r"])).toEqual([
		{text: "The ", match: false},
		{text: "card r", match: true},
		{text: "eader", match: false},
	]);
	expect(queryTerms(parseQuery("from:ada loom"))).toEqual({
		from: ["loom", "ada"],
		subject: ["loom"],
	});
});
