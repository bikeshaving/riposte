import {expect, test} from "@b9g/libuild/test";

import {decideLink, parseMailto} from "../src/links.ts";

test("web links open and mail links compose", () => {
	expect(decideLink("https://example.com/a").action).toBe("open");
	expect(decideLink("http://example.com").action).toBe("open");
	expect(decideLink("mailto:ada@example.com").action).toBe("mailto");
});

test("other schemes and partial addresses are refused", () => {
	for (const href of [
		"file:///etc/passwd",
		"javascript:alert(1)",
		"slack://open",
		"ms-settings:privacy",
		"/relative/path",
		"example.com",
	]) {
		expect(decideLink(href).action).toBe("refuse");
	}
});

test("lookalike domains show their punycode form", () => {
	const decision = decideLink("https://pаypal.com/login");
	expect(decision.action).toBe("open");
	expect(decision.action === "open" && decision.url.host).toBe(
		"xn--pypal-4ve.com",
	);
});

test("mailto fields become a draft", () => {
	const url = new URL(
		"mailto:ada@example.com?cc=grace@example.com&subject=Hi%20there&body=Hello%0Aworld",
	);
	expect(parseMailto(url)).toEqual({
		to: "ada@example.com",
		cc: "grace@example.com",
		subject: "Hi there",
		body: "Hello\nworld",
	});
});
