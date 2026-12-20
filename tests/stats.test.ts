import {expect, test} from "@b9g/libuild/test";

import {describeKey} from "../scripts/stats.ts";

function page(within: string | null, field = false): Document {
	const active = {
		localName: field ? "div" : "body",
		closest: (query: string) =>
			within && query.split(", ").includes(within) ? {} : null,
	};
	return {
		activeElement: {
			...active,
			closest: (query: string) =>
				query.includes("contenteditable")
					? (field ? {} : null)
					: active.closest(query),
		},
	} as unknown as Document;
}

function key(name: string, mods: Partial<KeyboardEvent> = {}): KeyboardEvent {
	return {key: name, ctrlKey: false, altKey: false, metaKey: false, ...mods} as
		KeyboardEvent;
}

test("slow keys are named with their view, and typed text never is", () => {
	expect(describeKey(key("j"), page(null))).toBe("j in list");
	expect(describeKey(key("Enter"), page(".pager"))).toBe("Enter in message");
	expect(describeKey(key("d", {ctrlKey: true}), page(null))).toBe(
		"C-d in list",
	);
	expect(describeKey(key(" "), page(".pager"))).toBe("Space in message");
	expect(describeKey(key("s"), page(".compose", true))).toBe(
		"typing in compose",
	);
	expect(describeKey(key(" "), page(".compose", true))).toBe(
		"typing in compose",
	);
	expect(describeKey(key("Enter"), page(".compose", true))).toBe(
		"Enter in compose",
	);
	expect(describeKey(key("s", {ctrlKey: true}), page(".compose", true))).toBe(
		"C-s in compose",
	);
});
