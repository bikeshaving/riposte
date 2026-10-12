import {expect, test} from "@b9g/libuild/test";

import {decideLink, describeLink, parseMailto} from "../src/links.ts";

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

test("a link shows where it really goes and warns about mismatches", () => {
	expect(
		describeLink(
			"https://www.google.com/url?q=https://evil.example/login&sa=D",
			"paypal.com",
		),
	).toEqual({
		shown: "https://evil.example/login  (through www.google.com)",
		warnings: ["The text says paypal.com, but the link goes to evil.example"],
	});
	expect(describeLink("https://xn--pple-43d.com/", "Apple").warnings).toEqual([
		"xn--pple-43d.com is written аpple.com",
	]);
	expect(
		describeLink(
			"https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fa",
			"https://example.com/a",
		),
	).toEqual({
		shown: "https://example.com/a  (through nam12.safelinks.protection.outlook.com)",
		warnings: [],
	});
	expect(describeLink("https://mail.example.co.uk/x", "example.co.uk").warnings)
		.toEqual([]);
	expect(
		describeLink("https://shop.example/", "Shop now").warnings,
	).toEqual([]);
	expect(describeLink("https://evil.example/", "Write support@paypal.com"))
		.toEqual({shown: "https://evil.example/", warnings: []});
});
