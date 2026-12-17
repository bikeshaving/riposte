import {readFile} from "node:fs/promises";

import {expect, test} from "@b9g/libuild/test";

import {htmlFromText, type Message} from "../src/message.ts";
import {formatDate, namesOnly} from "../src/pager.tsx";
import {openPager, type PagerOptions, type PagerSession} from "../src/view.tsx";
import {CELL, FakeTerminal, frame, type} from "./terminal.ts";

function message(html: string, text = ""): Message {
	return {
		from: "Ada <ada@example.com>",
		to: "bob@example.com",
		cc: "",
		subject: "Weekly digest",
		date: "",
		html,
		text,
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
	options: Partial<PagerOptions> = {},
	text = "",
): Promise<void> {
	const terminal = new FakeTerminal({cols: 40, rows: 12});
	const session = await openPager(message(html, text), {
		transport: terminal.transport,
		cellSize: CELL,
		...options,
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

test("the pager shows headers and the message in a shadow root", async () => {
	await withPager(
		"<style>p { color: red }</style><p>hi</p>",
		async ({session, document}) => {
			expect(document.querySelector(".headers").textContent).toContain(
				"Weekly digest",
			);
			const view = document.querySelector("mail-view");
			expect(view.shadowRoot.querySelector("p").textContent).toBe("hi");
			const outside = document.querySelector(".headers .from");
			expect(session.term.window.getComputedStyle(outside).color).not.toBe(
				"rgb(255, 0, 0)",
			);
		},
	);
});

test("j, counts, End and Home move through the message", async () => {
	await withPager(LONG, async ({scroller, type}) => {
		await type("j");
		expect(scroller.scrollTop).toBe(CELL.height);
		await type("5j");
		expect(scroller.scrollTop).toBe(6 * CELL.height);
		await type("\x1b[F");
		expect(scroller.scrollTop).toBe(
			scroller.scrollHeight - scroller.clientHeight,
		);
		await type("\x1b[H");
		expect(scroller.scrollTop).toBe(0);
		await type("\x1b[B");
		expect(scroller.scrollTop).toBe(CELL.height);
	});
});

test("Ctrl+D and Ctrl+U scroll half a page", async () => {
	await withPager(LONG, async ({scroller, type}) => {
		await type("\x04");
		const half = scroller.scrollTop;
		expect(half).toBeGreaterThan(CELL.height);
		expect(half).toBeLessThan(scroller.clientHeight);
		await type("\x04");
		expect(scroller.scrollTop).toBe(2 * half);
		await type("\x15");
		expect(scroller.scrollTop).toBe(half);
	});
});

test("the status line shows the position", async () => {
	await withPager(LONG, async ({document, type}) => {
		expect(document.querySelector(".position").textContent).toBe("Top");
		await type("\x1b[F");
		expect(document.querySelector(".position").textContent).toBe("Bot");
	});
});

test("keys can be remapped", async () => {
	await withPager(
		LONG,
		async ({scroller, type}) => {
			await type("n");
			expect(scroller.scrollTop).toBe(CELL.height);
		},
		{bindings: {n: "down"}},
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
			for (let i = 0; i < 150 && !document.querySelector(".notice"); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			expect(document.querySelector(".notice").textContent).toBe(
				"1 image blocked · i shows them",
			);
		},
	);
});

test("/ finds text, scrolls to it and n N step through matches", async () => {
	const html = LONG + "<p>the end</p><p>the END again</p>";
	await withPager(html, async ({document, session, scroller, type}) => {
		const selected = () => session.term.window.getSelection()?.toString() ?? "";
		await type("/");
		expect(document.querySelector(".find input")).not.toBe(null);
		await type("line 50");
		for (let i = 0; i < 100 && selected() !== "line 50"; i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(selected()).toBe("line 50");
		expect(scroller.scrollTop).toBeGreaterThan(0);
		await type("\r");
		expect(document.querySelector(".find")).toBe(null);
		expect(document.querySelector(".found").textContent).toContain("1/1");

		await type("/");
		await type("the   end");
		await type("\r");
		expect(selected()).toBe("the end");
		expect(document.querySelector(".found").textContent).toContain("1/2");
		await type("n");
		expect(selected()).toBe("the END");
		await type("n");
		expect(selected()).toBe("the end");
		await type("N");
		expect(selected()).toBe("the END");
		await type("\x1b");
		await new Promise((resolve) => setTimeout(resolve, 60));
		await type("");
		expect(document.querySelector(".found")).toBe(null);
		expect(selected()).toBe("");
		expect(document.querySelector(".pager")).not.toBe(null);
	});
});

test("a search with no matches says so", async () => {
	await withPager(
		"<p>hi</p><style>p { color: red }</style>",
		async ({document, type}) => {
			await type("/");
			await type("color");
			await type("\r");
			expect(document.querySelector(".notice").textContent).toBe(
				"Not found: color",
			);
			expect(document.querySelector(".found")).toBe(null);
		},
	);
});

test("t switches between the HTML and plain text made from it", async () => {
	await withPager(
		"<p><b>Rich</b> version</p>",
		async ({document, type}) => {
			const shown = () =>
				document.querySelector(".version:not(.hidden) mail-view").shadowRoot
					.textContent;
			expect(shown()).toContain("Rich version");
			await type("t");
			expect(shown()).toContain("Rich version");
			expect(
				document.querySelector(".version:not(.hidden) mail-view").shadowRoot
					.querySelector(".riposte-markdown strong").textContent,
			).toBe("Rich");
			expect(document.querySelector(".notice").textContent).toBe(
				"Plain text, made from the HTML",
			);
			await type("t");
			expect(shown()).toContain("Rich version");
			expect(document.querySelector(".notice").textContent).toBe("HTML");
		},
		{},
		"Plain version\n",
	);
});

test("t on HTML-only mail makes a plain version from what is shown", async () => {
	await withPager(
		'<style>.pre { display: none; }</style><div class="pre">preheader</div><h1>Sale</h1><p>Two <b>days</b> left</p><table><tr><td>Shirts</td><td>$20</td></tr></table>',
		async ({document, type}) => {
			await type("t");
			expect(document.querySelector(".notice").textContent).toBe(
				"Plain text, made from the HTML",
			);
			const root =
				document.querySelector(".version:not(.hidden) mail-view").shadowRoot;
			expect(
				root.querySelector("mail-body").classList.contains("riposte-markdown"),
			).toBe(true);
			expect(root.querySelector("h1").textContent).toBe("Sale");
			expect(root.querySelector("strong").textContent).toBe("days");
			expect(root.textContent).toContain("Shirts");
			expect(root.textContent).toContain("$20");
			expect(root.textContent).not.toContain("preheader");
			await type("t");
			expect(document.querySelector(".notice").textContent).toBe("HTML");
		},
	);
});

test("t on plain text mail says there is no other version", async () => {
	await withPager(
		htmlFromText("hi"),
		async ({document, type}) => {
			await type("t");
			expect(document.querySelector(".notice").textContent).toBe(
				"This message has no other version.",
			);
		},
		{},
		"hi",
	);
});

test("q closes the pager", async () => {
	await withPager("<p>hi</p>", async ({session, terminal}) => {
		terminal.send("\x11");
		await session.closed;
		expect(session.term.document.querySelector(".pager")).toBe(null);
	});
});

test("Tab focuses a link, marks it clearly and shows where it goes", async () => {
	await withPager(
		'<style>a { color: #a8aaaf; background: #f2f4f6 }</style><p>Read <a href="https://example.com/real">this</a>.</p>',
		async ({document, session, type}) => {
			await type("\t");
			const view = document.querySelector("mail-view");
			const link = view.shadowRoot.activeElement;
			expect(link.textContent).toBe("this");
			const style = session.term.window.getComputedStyle(link);
			expect(style.backgroundColor).toBe("rgb(49, 135, 152)");
			expect(style.color).toBe("rgb(255, 255, 255)");
			expect(document.querySelector(".status .link").textContent)
				.toBe("https://example.com/real");
		},
	);
});

test("Tab moves between links and the status line follows", async () => {
	await withPager(
		'<p>Read <a href="https://example.com/first">one</a> or <a href="https://example.com/second">two</a>.</p>',
		async ({document, type}) => {
			await type("\t");
			expect(document.querySelector(".status .link").textContent)
				.toBe("https://example.com/first");
			await type("\t");
			expect(document.querySelector(".status .link").textContent)
				.toBe("https://example.com/second");
			await type("\r");
			expect(document.querySelector(".link-dialog .href").textContent)
				.toBe("https://example.com/second");
			await type("n");
			expect(document.querySelector(".link-dialog")).toBe(null);
		},
	);
});

test("a link asks before opening, and opens only on y", async () => {
	const opened: string[] = [];
	await withPager(
		'<p><a href="https://example.com/real?x=1">this</a></p>',
		async ({document, type}) => {
			await type("\t");
			await type("\r");
			expect(document.querySelector(".link-dialog .href").textContent)
				.toBe("https://example.com/real?x=1");
			expect(opened).toEqual([]);
			await type("n");
			expect(document.querySelector(".link-dialog")).toBe(null);
			await type("\r");
			await type("y");
			expect(opened).toEqual(["https://example.com/real?x=1"]);
			expect(document.querySelector(".status .notice").textContent)
				.toBe("Opened example.com");
		},
		{onopen: (url: URL) => opened.push(url.href)},
	);
});

test("the link dialog shows the whole link, where a redirect ends up and what to doubt", async () => {
	const long = `https://example.com/${"a".repeat(300)}`;
	const redirect =
		"https://www.google.com/url?q=https%3A%2F%2Fevil.example%2Flogin";
	await withPager(
		`<p><a href="${long}">long</a> <a href="${redirect}">paypal.com</a></p>`,
		async ({document, type}) => {
			const lines = () =>
				[...document.querySelectorAll(".link-dialog > div")].map((line: any) =>
					line.textContent);
			await type("\t");
			await type("\r");
			expect(lines()).toEqual(["Open this link?", long, "y open · n cancel"]);
			await type("n");
			await type("\t");
			await type("\r");
			expect(lines()).toEqual([
				"Open this link?",
				"https://evil.example/login",
				`It goes through www.google.com: ${redirect}`,
				"⚠ The text says paypal.com, but the link goes to evil.example",
				"y open · n cancel",
			]);
		},
	);
});

test("links to other schemes are refused", async () => {
	const opened: string[] = [];
	await withPager(
		'<p><a href="file:///etc/passwd">local</a></p>',
		async ({document, type}) => {
			await type("\t");
			await type("\r");
			expect(document.querySelector(".status .notice").textContent)
				.toBe("Riposte does not open file: links");
			expect(document.querySelector(".link-dialog")).toBe(null);
		},
		{onopen: (url: URL) => opened.push(url.href)},
	);
	expect(opened).toEqual([]);
});

test("A lists the attachments, and o opens the chosen one", async () => {
	const terminal = new FakeTerminal({cols: 60, rows: 14});
	const opened: URL[] = [];
	const files = [
		{name: "notes.pdf", type: "application/pdf", size: 120_400},
		{name: "run.command", type: "application/octet-stream", size: 12},
	].map(({name, type: mimeType, size}) => ({
		filename: name,
		mimeType,
		size,
		content: new Uint8Array(size),
	}));
	const session = await openPager(
		{...message("<p>See attached.</p>"), attachments: files},
		{
			transport: terminal.transport,
			cellSize: CELL,
			onopen: (url) => opened.push(url),
		},
	);
	try {
		await frame(session.term);
		const document = session.term.document as any;
		const press = (data: string) => type(terminal, session.term, data);
		const text = (selector: string) =>
			document.querySelector(selector)?.textContent ?? null;
		expect(text(".attached")).toBe("2 attachmentsA");
		await press("A");
		expect(text(".attached")).toBe(null);
		expect(text(".attachment.selected")).toBe("notes.pdfPDF120 KB");
		await press("j");
		expect(text(".attachment.selected .name")).toBe("run.command");
		await press("o");
		await frame(session.term);
		expect(opened).toEqual([]);
		expect(text(".status .notice"))
			.toBe("riposte won't open .command files. s saves it.");
		await press("k");
		await press("o");
		for (let i = 0; i < 100 && !opened.length; i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(opened.length).toBe(1);
		expect(opened[0].pathname.endsWith("/notes.pdf")).toBe(true);
		await frame(session.term);
		expect(text(".status .notice")).toBe("Opened notes.pdf.");
		await press("\x1b");
		expect(document.querySelector(".attachment")).toBe(null);
		expect(text(".attached")).not.toBe(null);
	} finally {
		await session.term.dispose();
	}
});

test("From carries the check mark, and gc or a click explains the checks", async () => {
	const terminal = new FakeTerminal({cols: 100, rows: 14});
	const session = await openPager(
		{
			...message("<p>Confirm your details.</p>"),
			from: "Bank <alerts@bank.example>",
			headers: [
				{
					key: "authentication-results",
					value:
						"mx.google.com; dkim=pass header.i=@sendgrid.net; spf=pass smtp.mailfrom=sendgrid.net; dmarc=fail header.from=bank.example",
				},
			],
		},
		{transport: terminal.transport, cellSize: CELL},
	);
	try {
		await frame(session.term);
		const document = session.term.document as any;
		const press = (data: string) => type(terminal, session.term, data);
		const text = (selector: string) =>
			document.querySelector(selector)?.textContent ?? null;
		const details =
			"This email failed mx.google.com's checks for bank.example: SPF pass · DKIM pass (sendgrid.net, not the From domain) · DMARC fail";
		expect(text(".headers .check")).toBe("✗");
		expect(text(".status .verdict")).toBe(null);
		await press("gc");
		expect(text(".status .verdict")).toBe(details);
		await press("j");
		expect(text(".status .verdict")).toBe(null);
		await press("\t");
		await press("\r");
		expect(text(".status .verdict")).toBe(details);
	} finally {
		await session.term.dispose();
	}
});

test("dates leave out this year and add how long ago", () => {
	const now = new Date(2026, 9, 15, 12, 0);
	expect(formatDate(new Date(2026, 9, 15, 11, 15), now))
		.toMatch(/^Thu, Oct 15.*11:15 AM \(45m\)$/);
	expect(formatDate(new Date(2026, 9, 12, 9, 0), now))
		.toMatch(/^Mon, Oct 12.*9:00 AM \(3d\)$/);
	expect(formatDate(new Date(2025, 0, 2, 9, 0), now))
		.toMatch(/^Thu, Jan 2, 2025.*9:00 AM$/);
	expect(formatDate("not a date", now)).toBe("not a date");
});

test("several recipients are shown by name", () => {
	expect(
		namesOnly(
			"Ada Lovelace <ada@example.com>, \"Babbage, Charles\" <cb@example.com>, mary@example.org",
		),
	).toBe("Ada Lovelace, Babbage, Charles, mary@example.org");
});

test("an email's fixed and absolute boxes can't cover the headers", async () => {
	const html = `<style>html { contain: none !important; }</style>
		<div style="position: fixed; top: 0; left: 0; right: 0; height: 3em">Fake fixed</div>
		<div style="position: absolute; top: -20em; left: 0; height: 30em">Fake absolute</div>
		${LONG}`;
	await withPager(html, async ({session}) => {
		const screen = session.term.renderANSI()
			.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "")
			.split("\n")
			.map((line) => line.trim());
		expect(screen.slice(0, 4)).toEqual([
			"Ada <ada@example.com>",
			"to bob@example.com",
			"Weekly digest",
			"─".repeat(40),
		]);
		expect(screen[4]).toBe("Fake fixed");
	});
});

test("Ctrl+C copies the selection and keeps it, and Ctrl+Q quits", async () => {
	const {calls, run} = {
		calls: [] as string[],
		run: (command: string, _: string[], input: string) => {
			calls.push(`${command}: ${input}`);
			return Promise.resolve();
		},
	};
	await withPager(
		"<p>first</p><p>second</p>",
		async ({document, session, terminal, type}) => {
			const selection = session.term.window.getSelection()!;
			const view = document.querySelector(".version:not(.hidden) mail-view");
			const range = document.createRange();
			range.selectNodeContents(view.shadowRoot.querySelectorAll("p")[1]);
			selection.removeAllRanges();
			selection.addRange(range);
			await type("\x03");
			for (let i = 0; i < 50 && !calls.length; i++) {
				await new Promise((resolve) => setTimeout(resolve, 10));
			}

			expect(calls).toEqual(["pbcopy: second"]);
			await type("");
			expect(document.querySelector(".status").textContent).toContain(
				"Copied.",
			);
			expect(selection.toString()).toBe("second");
			terminal.send("\x11");
			for (let i = 0; i < 50 && document.querySelector(".pager"); i++) {
				await new Promise((resolve) => setTimeout(resolve, 10));
			}

			expect(document.querySelector(".pager")).toBe(null);
		},
		{clipboard: {env: {}, platform: "darwin", run}},
	);
});

test("Tab stops on an email's images, and Enter opens one in its app", async () => {
	const terminal = new FakeTerminal({cols: 40, rows: 12});
	const opened: URL[] = [];
	const bell = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
	const html = [
		'<p><img src="cid:bell" alt="Brass bell" width="200"></p>',
		'<p><img src="cid:pixel" width="1" height="1"></p>',
		'<p><a href="https://example.com/">',
		'<img src="cid:bell" alt="linked" width="200"></a></p>',
	].join("");
	const session = await openPager(
		{
			...message(html),
			inline: [
				{contentId: "bell", mimeType: "image/png", content: bell},
				{contentId: "pixel", mimeType: "image/gif", content: new Uint8Array(4)},
			],
		},
		{
			transport: terminal.transport,
			cellSize: CELL,
			onopen: (url) => opened.push(url),
		},
	);
	try {
		await frame(session.term);
		const document = session.term.document as any;
		const press = (data: string) => type(terminal, session.term, data);
		const status = () => document.querySelector(".status").textContent;
		await press("\t");
		expect(status()).toContain("Brass bell · Enter opens it");
		await press("\r");
		for (let i = 0; i < 100 && !opened.length; i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(opened.length).toBe(1);
		expect(decodeURIComponent(opened[0].pathname).endsWith("/Brass bell.png"))
			.toBe(true);
		expect(new Uint8Array(await readFile(opened[0]))).toEqual(bell);
		await press("\t");
		expect(status()).toContain("example.com/ · o opens the picture");
		await press("o");
		for (let i = 0; i < 100 && opened.length < 2; i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(decodeURIComponent(opened[1].pathname).endsWith("/linked.png"))
			.toBe(true);
	} finally {
		await session.term.dispose();
	}
});

test("an email file opens as plain text when that's the setting", async () => {
	await withPager(
		"<p><b>Rich</b> version</p>",
		async ({document}) => {
			expect(
				document.querySelector(".version:not(.hidden) mail-view").shadowRoot
					.querySelector(".riposte-markdown strong")?.textContent,
			).toBe("Rich");
		},
		{plain: true},
		"Plain version\n",
	);
});

test("an email file follows the keys the settings changed", async () => {
	await withPager(
		LONG,
		async ({scroller, type}) => {
			expect(scroller.scrollTop).toBe(0);
			await type("j");
			expect(scroller.scrollTop).toBe(0);
			await type("n");
			expect(scroller.scrollTop).toBeGreaterThan(0);
		},
		{keys: {reader: {down: ["n"]}}},
	);
});

test("? shows the keys an email file can use, and closes again", async () => {
	await withPager("<p>hi</p>", async ({document, type}) => {
		await type("?");
		const help = document.querySelector(".help");
		expect(help).not.toBe(null);
		const labels = [...help.querySelectorAll(".help-label")]
			.map((each: any) => each.textContent);
		expect(labels).toContain("find");
		expect(labels).toContain("quit");
		expect(labels).not.toContain("reply");
		expect(labels).not.toContain("archive");
		expect(labels).not.toContain("back to the list");
		await type("?");
		expect(document.querySelector(".help")).toBe(null);
		await type("?");
		await type("\x1b");
		expect(document.querySelector(".help")).toBe(null);
	});
});
