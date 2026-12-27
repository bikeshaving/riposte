import {expect, test} from "@b9g/libuild/test";
import {TermDOM} from "@b9g/termdom";

import {readFixture} from "../src/demo.ts";
import {htmlFromText, readMessage} from "../src/message.ts";
import {
	foldQuotes,
	mountMessage,
	type ParserWindow,
	prepare,
	rewriteSelector,
	sanitize,
	toggleQuote,
	usesOwnColors,
} from "../src/render.tsx";
import {FakeTerminal, frame} from "./terminal.ts";

function parse(html: string): Document {
	const {window} = new TermDOM() as any;
	return new window.DOMParser().parseFromString(html, "text/html");
}

test("scripts, frames and handlers are removed", () => {
	const document = parse(
		`
		<script>alert(1)</script>
		<iframe src="https://example.com"></iframe>
		<object data="x.swf"></object>
		<p onclick="alert(1)" onmouseover="x()">text</p>
		<a href="javascript:alert(1)">link</a>
		<a href=" java\tscript:alert(1)">tricky</a>
		<a href="https://example.com">fine</a>
	`,
	);
	sanitize(document);
	const html = document.body.innerHTML;
	expect(html).not.toContain("script>");
	expect(html).not.toContain("iframe");
	expect(html).not.toContain("object");
	expect(html).not.toContain("onclick");
	expect(html).not.toContain("onmouseover");
	expect(html).not.toContain("javascript");
	expect(html).toContain('href="https://example.com"');
});

test("remote images are blocked and counted", () => {
	const document = parse(
		`
		<img src="https://tracker.example/p.gif">
		<img srcset="https://example.com/a.png 2x">
		<table background="http://example.com/bg.png"></table>
		<img src="cid:logo@example.com">
		<img src="data:image/png;base64,AAAA">
	`,
	);
	const {blocked} = sanitize(document);
	expect(blocked.length).toBe(3);
	expect(document.querySelectorAll("img[src]").length).toBe(2);
	expect(document.querySelector("table")!.hasAttribute("background")).toBe(
		false,
	);
});

test("remote loads in CSS are blocked", () => {
	const document = parse(
		`
		<style>
			@import url("https://example.com/a.css");
			@import "https://example.com/b.css";
			body { background: url(https://example.com/bg.png) #fff; }
			.logo { background-image: url('cid:logo'); }
		</style>
		<div style="background: url(http://example.com/x.png)">x</div>
	`,
	);
	const {blocked} = sanitize(document);
	const css = document.querySelector("style")!.textContent!;
	expect(css).not.toContain("example.com");
	expect(css).toContain("#fff");
	expect(css).toContain("cid:logo");
	expect(document.querySelector("div")!.getAttribute("style")).not.toContain(
		"http",
	);
	expect(blocked.length).toBe(4);
});

test("escaped url() drops the whole stylesheet", () => {
	const document = parse(
		"<style>p { color: red; background: \\75rl(https://example.com/x.png) }</style>",
	);
	const {blocked} = sanitize(document);
	expect(document.querySelector("style")!.textContent).toBe("");
	expect(blocked.length).toBe(1);
});

test("template contents are sanitized", () => {
	const document = parse(
		'<div><template shadowrootmode="open"><img src="https://x.example/p.gif"><script>1</script></template></div>',
	);
	sanitize(document);
	const template = document.querySelector("template");
	const root: ParentNode = template
		? template.content
		: document.querySelector("div")!.shadowRoot!;
	expect(root.querySelector("script")).toBe(null);
	expect(root.querySelector("img")!.hasAttribute("src")).toBe(false);
});

test("remote loads are kept when allowed", () => {
	const document = parse(
		'<img src="https://example.com/a.png"><style>p{background:url(https://example.com/b.png)}</style>',
	);
	const {blocked} = sanitize(document, {remote: true});
	expect(blocked.length).toBe(0);
	expect(document.querySelector("img")!.getAttribute("src")).toBe(
		"https://example.com/a.png",
	);
});

const term = new TermDOM({transport: new FakeTerminal().transport});
const window = term.window as unknown as ParserWindow;

async function folded(
	file: string,
	kind: "html" | "text" = "html",
): Promise<{did: boolean; start: string; document: Document}> {
	const message = await readMessage(await readFixture(`mail/${file}`));
	const html = kind === "html" ? message.html : htmlFromText(message.text);
	const {document} = prepare(window, html);
	const did = foldQuotes(document, message.subject);
	const after = document.querySelector("[data-riposte-fold] + *");
	const start = after
		? (after.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 20)
		: "";
	return {did, start, document};
}

test("each mail client's quoted history is folded", async () => {
	const cases: Array<[string, "html" | "text", string]> = [
		["client-gmail-thread.eml", "html", "On Tue, 10 Oct 1843"],
		["client-gmail-thread.eml", "text", "On Tue, 10 Oct 1843"],
		["client-apple-mail.eml", "html", "On 9 Oct 1843, at 14"],
		["client-ios-mail.eml", "html", "On Oct 11, 1843, at"],
		["client-outlook-desktop.eml", "html", "From: Ada Lovelace <"],
		["client-outlook-desktop.eml", "text", "From: Ada Lovelace <"],
		["client-outlook-web.eml", "html", ""],
		["client-long-chain.eml", "html", ""],
	];
	for (const [file, kind, start] of cases) {
		const result = await folded(file, kind);
		expect({
			file,
			kind,
			did: result.did,
			start: result.start.slice(0, start.length),
		})
			.toEqual({file, kind, did: true, start});
	}
});

test("interleaved replies, forwards and short quotes stay open", async () => {
	for (const file of [
		"client-mutt-plain.eml",
		"client-thunderbird.eml",
		"client-gmail-forward.eml",
		"mime-flowed-qp.eml",
	]) {
		for (const kind of ["html", "text"] as const) {
			expect({file, kind, did: (await folded(file, kind)).did})
				.toEqual({file, kind, did: false});
		}
	}
});

test("the fold button shows and hides the quote", async () => {
	const {document} = await folded("client-gmail-thread.eml");
	const body = document.createElement("mail-body");
	body.append(...document.body.childNodes);
	document.body.append(body);
	const button = document.querySelector("[data-riposte-fold]")!;
	expect(button.textContent).toBe("··· show quoted text");
	toggleQuote(button);
	expect(body.classList.contains("riposte-quotes")).toBe(true);
	expect(button.textContent).toBe("··· hide quoted text");
	toggleQuote(button);
	expect(body.classList.contains("riposte-quotes")).toBe(false);
});

test("html and body selectors are rewritten for a shadow root", () => {
	expect(rewriteSelector("body")).toBe("mail-body");
	expect(rewriteSelector("html > body .x")).toBe(":host > mail-body .x");
	expect(rewriteSelector("body.dark, p")).toBe("mail-body.dark, p");
	expect(rewriteSelector(".body, tbody, #body")).toBe(".body, tbody, #body");
	expect(rewriteSelector(":not(body) p")).toBe(":not(mail-body) p");
});

test("message styles stay inside the shadow root", async () => {
	const term = new TermDOM();
	const {document, window} = term as any;
	const {document: mail} = prepare(
		window,
		"<style>p { color: red } body { color: blue }</style><body class=x><p>mail</p><span>text</span></body>",
	);
	document.body.innerHTML = "<p id=outside>client</p><div id=host></div>";
	const host = document.getElementById("host");
	mountMessage(host, mail);
	const inside = host.shadowRoot.querySelector("p");
	const span = host.shadowRoot.querySelector("span");
	const outside = document.getElementById("outside");
	expect(window.getComputedStyle(inside).color).toBe("rgb(255, 0, 0)");
	expect(window.getComputedStyle(span).color).toBe("rgb(0, 0, 255)");
	expect(window.getComputedStyle(outside).color).not.toBe("rgb(255, 0, 0)");
	expect(host.shadowRoot.querySelector("mail-body").className).toBe("x");
	await term.dispose();
});

test("a message can be mounted again, as when a folded email is opened", async () => {
	const term = new TermDOM();
	const {document, window} = term as any;
	const {document: mail} = prepare(
		window,
		"<style>body { color: blue }</style><body><p>mail</p></body>",
	);
	document.body.innerHTML = "<div id=first></div><div id=second></div>";
	mountMessage(document.getElementById("first"), mail);
	document.getElementById("first").remove();
	const root = mountMessage(document.getElementById("second"), mail);
	const p = root.querySelector("p");
	expect(p?.textContent).toBe("mail");
	expect(window.getComputedStyle(p).color).toBe("rgb(0, 0, 255)");
	await term.dispose();
});

test("cells of borderless tables have no border, but mail's own rules win", async () => {
	const term = new TermDOM();
	const {document, window} = term as any;
	const {document: mail} = prepare(
		window,
		`<style>.ruled { border: 1px solid red }</style>
		<table id=plain><tr><td>a</td></tr></table>
		<table id=zero border="0"><tr><td>b</td><td class=ruled>c</td></tr></table>
		<table id=bordered border="1"><tr><td>d</td></tr></table>`,
	);
	document.body.innerHTML = "<div id=host></div>";
	const root = mountMessage(document.getElementById("host"), mail);
	const border = (selector: string) =>
		window.getComputedStyle(root.querySelector(selector)).borderTopStyle;
	expect(border("#plain td")).toBe("none");
	expect(border("#zero td")).toBe("none");
	expect(border("#zero .ruled")).toBe("solid");
	expect(border("#bordered td")).not.toBe("none");
	await term.dispose();
});

test("quotes get a bar unless the mail styles them itself", async () => {
	const term = new TermDOM();
	const {document, window} = term as any;
	const {document: mail} = prepare(
		window,
		`<style>.own { border-left: 2px solid red }</style>
		<blockquote id=plain><p>quoted</p><blockquote id=nested>deeper</blockquote></blockquote>
		<blockquote id=own class=own>styled</blockquote>`,
	);
	document.body.innerHTML = "<div id=host></div>";
	const root = mountMessage(document.getElementById("host"), mail);
	const style = (id: string) =>
		window.getComputedStyle(root.getElementById(id));
	expect(style("plain").borderLeftStyle).toBe("solid");
	expect(style("nested").borderLeftStyle).toBe("solid");
	expect(style("own").borderLeftColor).toBe("rgb(255, 0, 0)");
	await term.dispose();
});

test("mail that sets its own colors is shown on a white page", () => {
	const term = new TermDOM();
	const {window} = term as any;
	const colors = (html: string) =>
		usesOwnColors(prepare(window, html).document);
	expect(colors("<p>Hi, just text</p>")).toBe(false);
	expect(colors("<p style='border-color: red'>x</p>")).toBe(false);
	expect(colors("<p style='background: transparent'>x</p>")).toBe(false);
	expect(colors("<style>p { color: inherit }</style><p>x</p>")).toBe(false);
	expect(colors("<style>body { background-color: #f4f5f6 }</style>")).toBe(
		true,
	);
	expect(colors("<p style='color:#333'>x</p>")).toBe(true);
	expect(colors("<table bgcolor=white><tr><td>x</td></tr></table>")).toBe(true);
	expect(colors("<font color=navy>x</font>")).toBe(true);
	void term.dispose();
});

test("a white page has black text by default, and the mail can still change it", async () => {
	const term = new TermDOM();
	const {document, window} = term as any;
	document.body.innerHTML = "<div id=host></div>";
	const host = document.getElementById("host");
	const root = mountMessage(
		host,
		prepare(
			window,
			"<style>.card { background: #fff } .red { color: red }</style><div class=card><p id=plain>a</p><p id=red class=red>b</p></div>",
		).document,
	);
	const color = (id: string) =>
		window.getComputedStyle(root.getElementById(id)).color;
	expect(window.getComputedStyle(host).backgroundColor).toBe(
		"rgb(255, 255, 255)",
	);
	expect(color("plain")).toBe("rgb(0, 0, 0)");
	expect(color("red")).toBe("rgb(255, 0, 0)");
	await term.dispose();
});

test("handlers in mail never run, while parsing or after mounting", async () => {
	const term = new TermDOM();
	const {document, window} = term as any;
	const ran: string[] = [];
	window.__ran = ran;
	(globalThis as any).__ran = ran;
	const html = `
		<details id=d open ontoggle="__ran.push('toggle')"><summary>s</summary>x</details>
		<img src="x" onerror="__ran.push('error')" onload="__ran.push('load')">
		<body onload="__ran.push('body')"><p onclick="__ran.push('click')">p</p></body>`;
	const {document: mail} = prepare(window, html);
	await new Promise((resolve) => setTimeout(resolve, 50));
	document.body.innerHTML = "<div id=host></div>";
	const root = mountMessage(document.getElementById("host"), mail) as any;
	root.querySelector("p").click();
	root.getElementById("d").removeAttribute("open");
	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(ran).toEqual([]);
	expect(root.querySelector("[ontoggle], [onerror], [onclick]")).toBe(null);
	delete (globalThis as any).__ran;
	await term.dispose();
});

test("plain text is at most 80 columns wide, centered", async () => {
	const terminal = new FakeTerminal({cols: 160, rows: 12});
	const term = new TermDOM({transport: terminal.transport});
	const {document, window} = term as any;
	await term.attach();
	const {document: mail} = prepare(window, htmlFromText("word ".repeat(40)));
	document.body.innerHTML = "<div id=host></div>";
	const root = mountMessage(document.getElementById("host"), mail);
	await frame(term);
	const box = root.querySelector("mail-body > div")!.getBoundingClientRect();
	expect(box.width).toBe(80);
	expect(box.left).toBe(40);
	await term.dispose();
});

test("a padded cell's width leaves room for what's inside it", async () => {
	const term = new TermDOM();
	const {document, window} = term as any;
	const {document: mail} = prepare(
		window,
		[
			`<table><tr><td style="width:18px;height:18px;padding:8px">`,
			`<div id=icon style="width:100%;height:18px"></div>`,
			"</td></tr></table>",
			`<div id=sized style="box-sizing:border-box;width:18px;padding:8px">`,
			"</div>",
		].join(""),
		{remote: true},
	);
	document.body.innerHTML = "<div id=host></div>";
	const root = mountMessage(document.getElementById("host"), mail);
	const icon = root.querySelector("#icon")!.getBoundingClientRect();
	const cell = root.querySelector("td")!.getBoundingClientRect();
	const sized = root.querySelector("#sized")!.getBoundingClientRect();
	expect(icon.width).toBe(18);
	expect(cell.width).toBe(34);
	expect(sized.width).toBe(18);
	await term.dispose();
});

test("a cramped icon drops its alt, and a short alt keeps to one line", async () => {
	const term = new TermDOM();
	const {document, window} = term as any;
	const {document: mail} = prepare(
		window,
		[
			`<img src="https://example.com/fb.png" width="20"`,
			` alt="SuitShop on Facebook">`,
			`<img src="https://example.com/i.png" style="width:42px"`,
			` alt="Find Your Fit">`,
			`<img src="https://example.com/x.png" width="42" alt="X">`,
			`<img src="https://example.com/mets.png" alt="New York Mets">`,
			`<img src="https://example.com/hero.png" width="600"`,
			` alt="Our biggest sale of the year starts now">`,
			`<table style="table-layout: fixed"><tr><td>`,
			`<img src="https://example.com/sox.png" alt="Boston Red Sox">`,
			"</td></tr></table>",
		].join(""),
		{remote: true},
	);
	document.body.innerHTML = "<div id=host></div>";
	const root = mountMessage(document.getElementById("host"), mail);
	const images = Array.from(root.querySelectorAll("img")) as HTMLElement[];
	expect(images.map((image) => image.getAttribute("alt"))).toEqual([
		"",
		"",
		"X",
		"New York Mets",
		"Our biggest sale of the year starts now",
		"Boston Red Sox",
	]);
	expect(images.map((image) => window.getComputedStyle(image).whiteSpace))
		.toEqual(["normal", "normal", "nowrap", "nowrap", "normal", "normal"]);
	await term.dispose();
});

test("alt text shows inside mail that sets its font size to 0", async () => {
	const term = new TermDOM();
	const {document, window} = term as any;
	const {document: mail} = prepare(
		window,
		`<div style="font-size:0"><img src="cid:x" alt="Box of punch cards"></div>`,
		{remote: false},
	);
	document.body.innerHTML = "<div id=host></div>";
	const root = mountMessage(document.getElementById("host"), mail);
	const image = root.querySelector("img") as HTMLElement;
	expect(window.getComputedStyle(image).fontSize).not.toBe("0px");
	await term.dispose();
});
