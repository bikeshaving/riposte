import {expect, test} from "@b9g/libuild/test";
import {TermDOM} from "@b9g/termdom";

import {
	mountMessage,
	prepare,
	renderFilter,
	rewriteSelector,
	serializeDocument,
} from "../src/render.ts";

const strip = (text: string) => text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");

test("html and body selectors are rewritten for a shadow root", () => {
	expect(rewriteSelector("body")).toBe("mail-body");
	expect(rewriteSelector("html > body .x")).toBe(":host > mail-body .x");
	expect(rewriteSelector("body.dark, p")).toBe("mail-body.dark, p");
	expect(rewriteSelector(".body, tbody, #body")).toBe(".body, tbody, #body");
	expect(rewriteSelector(":not(body) p")).toBe(":not(mail-body) p");
});

test("the doctype survives serialization", () => {
	const {window} = new TermDOM() as any;
	const quirks = prepare(window, "<p>x</p>").document;
	expect(serializeDocument(quirks).startsWith("<html>")).toBe(true);
	const legacy = prepare(
		window,
		'<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd"><p>x</p>',
	).document;
	expect(serializeDocument(legacy)).toContain(
		'<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">',
	);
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

test("the filter renders at the given width without scripts", () => {
	const output = renderFilter(
		"<style>h1 { color: #ff0000 }</style><h1>Receipt</h1><script>document.body.innerHTML = 'pwned'</script><p>Thanks for your order, which ships soon.</p>",
		{width: 20, env: {COLORTERM: "truecolor"}},
	);
	const lines = strip(output).split("\n");
	expect(output).toContain("\x1b[38;2;255;0;0m");
	expect(lines[0].trimEnd()).toBe("Receipt");
	expect(strip(output)).not.toContain("pwned");
	for (const line of lines) {
		expect(line.length).toBeLessThanOrEqual(20);
	}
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

test("the filter draws no borders for a borderless table", () => {
	const output = strip(
		renderFilter(
			'<table border="0"><tr><td>alpha</td><td>beta</td></tr></table>',
			{width: 40, env: {}},
		),
	);
	expect(output).toContain("alpha");
	expect(output).not.toMatch(/[│─┌┐└┘]/);
});
