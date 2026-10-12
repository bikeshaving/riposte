import {expect, test} from "@b9g/libuild/test";

import {continueBlock, indentItem} from "../src/markdown-keys.ts";

function enter(text: string): string | null {
	const at = text.indexOf("|");
	const value = text.replace("|", "");
	const change = continueBlock(value, at, at);
	if (!change) {
		return null;
	}

	return change.value.slice(0, change.cursor) +
		"|" +
		change.value.slice(change.cursor);
}

test("Enter continues bullets, tasks and numbers", () => {
	expect(enter("- one|")).toBe("- one\n- |");
	expect(enter("  * nested|")).toBe("  * nested\n  * |");
	expect(enter("- [x] done|")).toBe("- [x] done\n- [ ] |");
	expect(enter("9. nine|")).toBe("9. nine\n10. |");
	expect(enter("1) one|")).toBe("1) one\n2) |");
	expect(enter("> quoted|")).toBe(null);
	expect(enter("- sp|lit")).toBe("- sp\n- |lit");
});

test("Enter on an empty item ends the list, and plain lines are left alone", () => {
	expect(enter("- one\n- |")).toBe("- one\n|");
	expect(enter("- [ ] |")).toBe("|");
	expect(enter("plain|")).toBe(null);
	expect(enter("-| one")).toBe(null);
	expect(continueBlock("- one", 0, 3)).toBe(null);
});

test("Tab and Shift+Tab indent and outdent list items", () => {
	expect(indentItem("- one\n- two", 8, 8, false)).toEqual({
		value: "- one\n  - two",
		cursor: 10,
	});
	expect(indentItem("- one\n  - two", 10, 10, true)).toEqual({
		value: "- one\n- two",
		cursor: 8,
	});
	expect(indentItem("- a\n- b", 0, 7, false)!.value).toBe("  - a\n  - b");
	expect(indentItem("- a", 0, 0, true)).toBe(null);
	expect(indentItem("text", 0, 0, false)).toBe(null);
});
