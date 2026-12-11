import {renderer} from "@b9g/crank/dom";
import {expect, test} from "@b9g/libuild/test";
import {TermDOM} from "@b9g/termdom";

import {
	continueBlock,
	indentItem,
	renderMarkdownLines,
} from "../src/compose.tsx";

const LINES = [
	"# Engine notes",
	"###### Small heading",
	"Some **bold** and *italic* and _under_ and ~~gone~~.",
	"`code`, ``two `ticks` ``, and \\*escaped\\* stars",
	"A [link](https://example.com \"title\") and <https://auto.example>",
	"> quoted *line*",
	"> > nested",
	">",
	"- first item",
	"  * nested **item**",
	"1. ordered",
	"```js",
	"const x = **not bold**;",
	"```",
	"",
	"Unclosed **bold and `tick",
	"Emoji ✉️ and 日本語 **text**",
	"- [ ] open task",
	"  - [x] done task",
	"---",
	"| a | b |",
	"| :- | -: |",
	"Note[^1]",
	"[^1]: The note.",
];

function render(lines: string[]): {term: any; host: any} {
	const term = new TermDOM() as any;
	const host = term.document.createElement("div");
	host.className = "text";
	term.document.body.append(host);
	renderer.render(
		renderMarkdownLines(lines.map((text, key) => ({text, key}))),
		host,
	);
	return {term, host};
}

test("every rendered line's text is exactly its Markdown source", () => {
	const {host} = render(LINES);
	const texts = [...host.children].map((line: any) => line.textContent);
	expect(texts).toEqual(LINES);
});

test("syntax is hidden except on the cursor line", () => {
	const {term, host} = render(["Some **bold** text", "More *em*"]);
	const style = term.document.createElement("style");
	style.textContent = ".text > div:not(.cursor) .mark { display: none; }";
	term.document.head.append(style);
	const visible = (line: any) =>
		[...line.querySelectorAll(".mark")]
			.filter(
				(mark: any) => term.window.getComputedStyle(mark).display !== "none",
			)
			.map((mark: any) => mark.textContent);
	const [first, second] = host.children;
	expect(visible(first)).toEqual([]);
	first.classList.add("cursor");
	expect(visible(first)).toEqual(["**", "**"]);
	expect(visible(second)).toEqual([]);
	expect(first.querySelector("strong").textContent).toBe("**bold**");
});

test("tasks, numbers, tables, rules and notes get their own classes", () => {
	const {host} = render([
		"- [ ] open",
		"- [x] done",
		"2. second",
		"***",
		"| a | b |",
		"|---|---|",
		"[^n]: note",
		"- plain",
	]);
	expect([...host.children].map((line: any) => line.className)).toEqual([
		"task",
		"task done",
		"",
		"rule",
		"table-row",
		"table-rule",
		"note",
		"bullet",
	]);
	expect(host.children[2].querySelector(".number").textContent).toBe("2.");
	expect(host.children[4].querySelectorAll(".pipe").length).toBe(3);
});

test("each quote level gets its own bar", () => {
	const {host} = render(["> one", "> > two", ">>> three", ">"]);
	const depths = [...host.children].map(
		(line: any) => line.querySelectorAll(".level").length,
	);
	expect(depths).toEqual([1, 2, 3, 1]);
	expect([...host.children].map((line: any) => line.textContent)).toEqual([
		"> one",
		"> > two",
		">>> three",
		">",
	]);
});

test("cached lines are reused, and a new fence re-renders the lines below it", () => {
	const drawn = new Map();
	const first = renderMarkdownLines([
		{text: "plain", key: 1},
		{text: "**bold**", key: 2},
	], drawn);
	const again = renderMarkdownLines([
		{text: "plain", key: 1},
		{text: "**bold**", key: 2},
	], drawn);
	expect(again[0]).toBe(first[0]);
	expect(again[1]).toBe(first[1]);
	const fenced = renderMarkdownLines([
		{text: "```", key: 3},
		{text: "plain", key: 1},
		{text: "**bold**", key: 2},
	], drawn);
	expect(fenced[1]).not.toBe(first[0]);
	expect(fenced[2].props.class).toBe("fence");
	const edited = renderMarkdownLines([
		{text: "```", key: 3},
		{text: "plainer", key: 1},
		{text: "**bold**", key: 2},
	], drawn);
	expect(edited[0]).toBe(fenced[0]);
	expect(edited[1]).not.toBe(fenced[1]);
	expect(edited[2]).toBe(fenced[2]);
});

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
