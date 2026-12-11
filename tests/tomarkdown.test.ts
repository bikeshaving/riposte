import {expect, test} from "@b9g/libuild/test";
import {TermDOM} from "@b9g/termdom";

import {markdownFromHTML} from "../src/tomarkdown.ts";

function convert(html: string): string {
	const {window} = new TermDOM() as any;
	const document = new window.DOMParser().parseFromString(html, "text/html");
	return markdownFromHTML(document.body);
}

test("paragraphs, headings, emphasis and links become Markdown", () => {
	expect(
		convert(
			"<h2>Notes</h2><p>The <b>engine</b> may <i>act</i> upon <s>numbers</s> " +
				'<a href="https://example.com/g">Note G</a>.</p>' +
				'<p>Mail <a href="mailto:ada@example.com">ada@example.com</a>' +
				"<br>Second line</p>",
		),
	).toBe(
		"## Notes\n\nThe **engine** may *act* upon ~~numbers~~ " +
			"[Note G](https://example.com/g).\n\n" +
			"Mail <mailto:ada@example.com>\nSecond line",
	);
});

test("lists, quotes and code keep their structure", () => {
	expect(
		convert(
			"<ul><li>One</li><li>Two<ol><li>a</li><li>b</li></ol></li></ul>" +
				"<blockquote><p>Quoted</p><p>Twice</p></blockquote>" +
				"<p>Use <code>a*b</code></p><pre>let x = 1;\n  x++;</pre>",
		),
	).toBe(
		"- One\n- Two\n\n  1. a\n  2. b\n\n> Quoted\n>\n> Twice\n\n" +
			"Use `a*b`\n\n```\nlet x = 1;\n  x++;\n```",
	);
});

test("layout tables flatten and data tables stay tables", () => {
	expect(
		convert(
			'<table width="600"><tr><td><img alt="Logo"></td></tr>' +
				"<tr><td><p>Hello there.</p><p>Second.</p></td></tr></table>" +
				"<table><tr><th>Item</th><th>Price</th></tr>" +
				"<tr><td>Shirt</td><td>$20</td></tr></table>",
		),
	).toBe(
		"Logo\n\nHello there.\n\nSecond.\n\n| Item | Price |\n| --- | --- |\n" +
			"| Shirt | $20 |",
	);
});

test("hidden parts, styles and Markdown characters are handled", () => {
	expect(
		convert(
			"<style>p { color: red; }</style>" +
				'<div style="display:none">preview text</div>' +
				'<div style="max-height:0;overflow:hidden">more preview</div>' +
				"<p>2 * 3 = 6, [not a link] and _plain_</p><p># not a heading</p>",
		),
	).toBe("2 \\* 3 = 6, \\[not a link\\] and \\_plain\\_\n\n\\# not a heading");
});

test("newsletter layouts read as Markdown", () => {
	expect(
		convert(
			'<table><tr><td><p>•</p></td><td><a href="https://e.com/a">First.</a> More.</td></tr>' +
				"<tr><td>•</td><td>Second.</td></tr></table>",
		),
	).toBe("- [First.](https://e.com/a) More.\n\n- Second.");
	expect(
		convert(
			'<p><a href="https://e.com/1"><strong>Staged</strong></a><a href="https://e.com/2"> </a>' +
				'<a href="https://e.com/3">→</a></p>',
		),
	).toBe("[**Staged** →](https://e.com/1)");
	expect(convert('<p style="text-transform: uppercase">Also new</p>')).toBe(
		"ALSO NEW",
	);
	expect(convert("<p>548​ Market​ St</p>")).toBe("548 Market St");
	expect(
		convert(
			"<style>.pre { display: none } .eyebrow { text-transform: uppercase }</style>" +
				'<div class="pre">preview</div><p class="eyebrow">Release</p>',
		),
	).toBe("RELEASE");
	expect(
		convert(
			'<table><tr><td><a href="https://e.com/p"><img alt="Valve oil"></a></td></tr>' +
				'<tr><td><a href="https://e.com/p">Valve oil</a></td></tr>' +
				'<tr><td><a href="https://e.com/p">Buy it</a></td></tr></table>',
		),
	).toBe("[Valve oil](https://e.com/p)\n\n[Buy it](https://e.com/p)");
});
