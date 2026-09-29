const NAMES = [
	"document",
	"window",
	"customElements",
	"HTMLElement",
	"Node",
	"Element",
	"Text",
	"NodeFilter",
	"Range",
	"Selection",
	"Event",
	"CustomEvent",
	"MutationObserver",
	"getComputedStyle",
];

export function installGlobals(window: object): void {
	for (const name of NAMES) {
		Object.defineProperty(globalThis, name, {
			value: (window as Record<string, unknown>)[name],
			configurable: true,
			writable: true,
		});
	}
}
