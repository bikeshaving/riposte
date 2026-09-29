import {expect, test} from "@b9g/libuild/test";

import type {Message} from "../src/message.ts";
import {openPager, type PagerSession} from "../src/view.ts";
import {FakeTerminal, frame, type} from "./terminal.ts";

function message(html: string): Message {
	return {
		from: "Ada <ada@example.com>",
		to: "bob@example.com",
		cc: "",
		subject: "Weekly digest",
		date: "",
		html,
		text: "",
		replyTo: "",
		messageId: "",
		references: "",
	};
}

const LONG = Array.from({length: 100}, (_, i) => `<p>line ${i + 1}</p>`)
	.join("");

interface Fixture {
	terminal: FakeTerminal;
	session: PagerSession;
	document: any;
	scroller: any;
	type(data: string): Promise<void>;
}

async function withPager(
	html: string,
	body: (fixture: Fixture) => Promise<void>,
	bindings?: Record<string, string>,
): Promise<void> {
	const terminal = new FakeTerminal({cols: 40, rows: 12});
	const session = await openPager(message(html), {
		transport: terminal.transport,
		bindings,
	});
	try {
		await frame(session.term);
		const document = session.term.document as any;
		await body({
			terminal,
			session,
			document,
			scroller: document.querySelector(".scroller"),
			type: (data) => type(terminal, session.term, data),
		});
	} finally {
		await session.term.dispose();
	}
}

// css gap: a flex or grid item that is a scroll container has an automatic
// minimum size of zero, so .scroller shrinks to the space left. TermDOM
// gives it its content height instead. See docs/engine-gaps.md.
const scrolls = test.todo;

test("the pager shows headers and the message in a shadow root", async () => {
	await withPager(
		"<style>p { color: red }</style><p>hi</p>",
		async ({session, document}) => {
			expect(document.querySelector(".headers").textContent).toContain(
				"Weekly digest",
			);
			const view = document.querySelector("mail-view");
			expect(view.shadowRoot.querySelector("p").textContent).toBe("hi");
			const outside = document.querySelector(".headers dd");
			expect(session.term.window.getComputedStyle(outside).color).not.toBe(
				"rgb(255, 0, 0)",
			);
		},
	);
});

scrolls("css gap: j, counts, G and gg move through the message", async () => {
	await withPager(LONG, async ({scroller, type}) => {
		await type("j");
		expect(scroller.scrollTop).toBe(1);
		await type("5j");
		expect(scroller.scrollTop).toBe(6);
		await type("G");
		expect(scroller.scrollTop).toBe(
			scroller.scrollHeight - scroller.clientHeight,
		);
		await type("gg");
		expect(scroller.scrollTop).toBe(0);
		await type("\x1b[B");
		expect(scroller.scrollTop).toBe(1);
	});
});

scrolls("css gap: the status line shows the position", async () => {
	await withPager(LONG, async ({document, type}) => {
		expect(document.querySelector(".position").textContent).toBe("Top");
		await type("G");
		expect(document.querySelector(".position").textContent).toBe("Bot");
	});
});

scrolls("css gap: keys can be remapped", async () => {
	await withPager(
		LONG,
		async ({scroller, type}) => {
			await type("n");
			expect(scroller.scrollTop).toBe(1);
		},
		{n: "down"},
	);
});

test("the status line shows a pending count", async () => {
	await withPager(LONG, async ({document, type}) => {
		await type("3");
		expect(document.querySelector(".pending").textContent).toBe("3");
		await type("j");
		expect(document.querySelector(".pending")).toBe(null);
	});
});

test("blocked remote images are reported", async () => {
	await withPager(
		'<img src="https://t.example/p.gif"><p>hi</p>',
		async ({document}) => {
			expect(document.querySelector(".notice").textContent).toContain(
				"1 remote resource blocked",
			);
		},
	);
});

test("q closes the pager", async () => {
	await withPager("<p>hi</p>", async ({session, terminal}) => {
		terminal.send("q");
		await session.closed;
		expect(session.term.document.querySelector(".pager")).toBe(null);
	});
});
