import {expect, test} from "@b9g/libuild/test";
import {TermDOM} from "@b9g/termdom";

import {installGlobals} from "../src/globals.ts";
import {FakeTerminal, frame, type} from "./terminal.ts";

const terminal = new FakeTerminal({cols: 40, rows: 12});
const term = new TermDOM({transport: terminal.transport});
installGlobals(term.window);
const {ContentAreaElement} = await import("@b9g/revise/contentarea.js");
const {EditableState} = await import("@b9g/revise/state.js");
term.window.customElements.define("content-area", ContentAreaElement);
await term.attach();

interface Change {
	value: string;
	source: string | null;
}

async function withArea(
	html: string,
	body: (area: any, changes: Change[]) => Promise<void>,
): Promise<void> {
	const document = term.document as any;
	document.body.innerHTML = `<content-area contenteditable="true">${html}</content-area>`;
	const area = document.querySelector("content-area");
	const changes: Change[] = [];
	area.addEventListener("contentchange", (ev: any) => {
		changes.push({value: area.value, source: ev.detail.source});
	});
	area.focus();
	await frame(term);
	await body(area, changes);
}

test("a content-area reads its value from the DOM", async () => {
	await withArea("<div>hello</div><div>world</div>", async (area) => {
		expect(area.value).toBe("hello\nworld\n");
	});
});

test("typing, Enter and Backspace fire contentchange", async () => {
	await withArea("<div>hello</div>", async (area, changes) => {
		area.setSelectionRange(5, 5);
		await type(terminal, term, " world");
		await type(terminal, term, "\r");
		await type(terminal, term, "x");
		await type(terminal, term, "\x7f");
		expect(area.value).toBe("hello world\n\n");
		expect(changes.map((change) => change.value)).toEqual([
			"hello\u00a0\n",
			"hello w\n",
			"hello wo\n",
			"hello wor\n",
			"hello worl\n",
			"hello world\n",
			"hello world\n\n",
			"hello world\nx\n",
			"hello world\n\n",
		]);
		expect(area.getSelectionRange()).toEqual({
			start: 12,
			end: 12,
			direction: "none",
		});
	});
});

test("setSelectionRange moves the caret", async () => {
	await withArea("<div>abcdef</div>", async (area) => {
		area.setSelectionRange(2, 2);
		await type(terminal, term, "X");
		expect(area.value).toBe("abXcdef\n");
	});
});

test("a state-driven editor survives a controlled re-render", async () => {
	await withArea("<div>ab</div>", async (area) => {
		const state = new EditableState({value: "ab\n"});
		area.addEventListener("contentchange", (ev: any) => {
			if (ev.detail.source === "render") {
				return;
			}

			const selection = area.getSelectionRange();
			ev.preventDefault();
			state.applyEdit(ev.detail.edit);
			area.innerHTML = state.value
				.slice(0, -1)
				.split("\n")
				.map((line: string) => `<div>${line.toUpperCase() || "<br>"}</div>`)
				.join("");
			area.source("render");
			area.setSelectionRange(selection.start, selection.end);
		});
		area.setSelectionRange(2, 2);
		await type(terminal, term, "c");
		await type(terminal, term, "d");
		expect(state.value).toBe("abcd\n");
		expect(area.value).toBe("ABCD\n");
		expect(area.getSelectionRange().start).toBe(4);
		expect(state.undo()).toBe(true);
	});
});

test("dispose", async () => {
	await term.dispose();
});
