import {expect, test} from "@b9g/libuild/test";

import {describeKey} from "../src/stats.ts";

function page(selector: string | null, active: object | null = null): Document {
	return {
		querySelector: (query: string) =>
			selector && query.split(", ").includes(selector) ? {} : null,
		activeElement: active,
	} as unknown as Document;
}

function key(name: string, mods: Partial<KeyboardEvent> = {}): KeyboardEvent {
	return {key: name, ctrlKey: false, altKey: false, metaKey: false, ...mods} as
		KeyboardEvent;
}

const field = {localName: "div", closest: () => ({})};

test("slow keys are named with their view, and typed text never is", () => {
	expect(describeKey(key("j"), page(null))).toBe("j in list");
	expect(describeKey(key("Enter"), page(".pager"))).toBe("Enter in message");
	expect(describeKey(key("d", {ctrlKey: true}), page(null))).toBe(
		"C-d in list",
	);
	expect(describeKey(key(" "), page(".pager"))).toBe("Space in message");
	expect(describeKey(key("s"), page(".compose", field))).toBe(
		"typing in compose",
	);
	expect(describeKey(key(" "), page(".compose", field))).toBe(
		"typing in compose",
	);
	expect(describeKey(key("Enter"), page(".compose", field))).toBe(
		"Enter in compose",
	);
	expect(describeKey(key("s", {ctrlKey: true}), page(".compose", field))).toBe(
		"C-s in compose",
	);
});
