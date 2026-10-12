import {expect, test} from "@b9g/libuild/test";
import {TermDOM} from "@b9g/termdom";

import {sanitize} from "../src/sanitize.ts";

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

test("a blocked icon too narrow for its alt text shows nothing", () => {
	const document = parse(
		`
		<img src="https://example.com/fb.png" width="20" alt="SuitShop on Facebook">
		<img src="https://example.com/i.png" style="width:42px" alt="Find Your Fit">
		<img src="https://example.com/x.png" width="42" alt="X">
		<img src="https://example.com/hero.png" width="600" alt="Trick or suit">
		<img src="https://example.com/a.png" alt="No size given">
	`,
	);
	sanitize(document);
	expect(
		Array.from(document.querySelectorAll("img"), (img) => img.alt),
	).toEqual(
		["", "", "X", "Trick or suit", "No size given"],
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
