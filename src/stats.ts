import {execFile} from "node:child_process";
import {appendFile, mkdir, writeFile} from "node:fs/promises";
import {homedir} from "node:os";
import {dirname, join} from "node:path";

interface Runtime {
	gc(force: boolean): void;
	generateHeapSnapshot(format: "v8"): string;
}

const runtime = (globalThis as {Bun?: Runtime}).Bun;
const JSC = "bun:jsc";
const jsc = runtime
	? import(JSC) as Promise<{
		startSamplingProfiler(): void;
		samplingProfilerStackTraces(): unknown;
	}>
	: Promise.resolve(null);

export function statsDirectory(
	env: Record<string, string | undefined>,
): string {
	const base = env.XDG_CACHE_HOME || join(homedir(), ".cache");
	return join(base, "riposte");
}

interface Counted {
	counts?: Record<string, number>;
}

interface Watched {
	document: Document;
	store(): Counted | null;
}

const SECOND = 1000;
const TICK = 500;

const SLOW_KEY = 50;
const FREEZE = 200;

interface Sample {
	at: number;
	cpu: number;
	major: number;
	minor: number;
	waits: number;
}

function sample(): Sample {
	const usage = process.resourceUsage();
	return {
		at: performance.now(),
		cpu: (usage.userCPUTime + usage.systemCPUTime) / 1000,
		major: usage.majorPageFault,
		minor: usage.minorPageFault,
		waits: usage.involuntaryContextSwitches,
	};
}

const FFI = "bun:ffi";

interface FFITools {
	dlopen(
		path: string,
		symbols: Record<string, {args: string[]; returns: string}>,
	): {symbols: Record<string, (...args: unknown[]) => number>};
	FFIType: Record<"ptr" | "u64" | "i32", string>;
	ptr(view: ArrayBufferView): unknown;
}
const SWAP_NAME = new TextEncoder().encode("vm.swapusage\0");
type SwapReader = () => number | null;
const swapReader: Promise<SwapReader | null> =
	runtime &&
		process.platform === "darwin"
		? (import(FFI) as Promise<FFITools>).then(({dlopen, FFIType, ptr}) => {
			const {symbols} = dlopen("/usr/lib/libSystem.B.dylib", {
				sysctlbyname: {
					args: [
						FFIType.ptr,
						FFIType.ptr,
						FFIType.ptr,
						FFIType.ptr,
						FFIType.u64,
					],
					returns: FFIType.i32,
				},
			});
			const out = new BigUint64Array(4);
			const length = new BigUint64Array(1);
			return () => {
			length[0] = 32n;
			return symbols.sysctlbyname(
				ptr(SWAP_NAME),
				ptr(out),
				ptr(length),
				null,
				0,
			) === 0
				? Number(out[2])
				: null;
			};
		}, () => null)
		: Promise.resolve(null);

let swap = {at: 0, text: ""};

function swapUsage(): Promise<string> {
	if (process.platform !== "darwin" || Date.now() - swap.at < 10 * SECOND) {
		return Promise.resolve(swap.text);
	}

	swap = {...swap, at: Date.now()};
	return swapReader.then((read) => {
		const used = read ? read() : null;
		if (used !== null) {
			swap = {at: swap.at, text: `swap ${(used / 1048576).toFixed(2)}M`};
			return swap.text;
		}

		return new Promise<string>((resolve) => {
			execFile("sysctl", ["-n", "vm.swapusage"], (error, out) => {
				const match = /used = (\S+)/.exec(out ?? "");
				swap = {at: swap.at, text: error || !match ? "" : `swap ${match[1]}`};
				resolve(swap.text);
			});
		});
	});
}

const NAMED = new Set([
	"Enter",
	"Escape",
	"Tab",
	"Backspace",
	"Delete",
	"ArrowUp",
	"ArrowDown",
	"ArrowLeft",
	"ArrowRight",
	"Home",
	"End",
	"PageUp",
	"PageDown",
	" ",
]);

function isTextField(element: Element | null): boolean {
	return !!element &&
		(element.localName === "input" ||
			element.localName === "textarea" ||
			!!element.closest("[contenteditable]:not([contenteditable=false])"));
}

export function describeKey(ev: KeyboardEvent, document: Document): string {
	const focused = document.activeElement;
	const where = focused?.closest(".dock, .compose")
		? "compose"
		: focused?.closest(".pager") ? "message" : "list";
	if (isTextField(document.activeElement) && !ev.ctrlKey && !ev.metaKey) {
		return NAMED.has(ev.key) && ev.key !== " "
			? `${ev.key} in ${where}`
			: `typing in ${where}`;
	}

	const name = ev.key === " " ? "Space" : ev.key;
	const modifiers = `${ev.ctrlKey ? "C-" : ""}${ev.altKey ? "M-" : ""}${
		ev.metaKey ? "D-" : ""
	}`;
	return `${modifiers}${name} in ${where}`;
}

function percentile(sorted: number[], p: number): number {
	return sorted.length
		? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
		: 0;
}

function round(n: number): string {
	return n.toFixed(0);
}

export function watchStats({
	document,
	store,
}: Watched, directory: string, every = 5 *
	60 *
	SECOND): () => void {
	const path = join(directory, "stats.log");
	const started = performance.now();
	let pressed: Sample | null = null;
	let pressedKey = "";
	let latencies: number[] = [];
	const settle = () => {
		if (pressed !== null) {
			const latency = performance.now() - pressed.at;
			latencies.push(latency);
			if (latency > SLOW_KEY) {
				slow("key", pressed, sample(), pressedKey);
			}

			pressed = null;
		}
	};
	const view = document.defaultView;
	const onkeydown = (ev: Event) => {
		if (pressed === null) {
			const key = sample();
			pressed = key;
			pressedKey = describeKey(ev as KeyboardEvent, document);
			view?.requestAnimationFrame(() =>
				view.requestAnimationFrame(() => {
					if (pressed === key) {
						settle();
					}
				}));
		}
	};
	document.addEventListener("keydown", onkeydown, true);
	const stdout = process.stdout;
	const write = stdout.write;
	stdout.write = function (this: unknown, ...args: unknown[]) {
		settle();
		return (write as (...a: unknown[]) => boolean).apply(this, args);
	} as typeof stdout.write;

	let freezes: number[] = [];
	let last = sample();
	const tick = setInterval(() => {
		const now = sample();
		const lag = now.at - last.at - TICK;
		if (lag > FREEZE) {
			freezes.push(lag);
			slow("freeze", last, now);
		}

		last = now;
	}, TICK);
	tick.unref();

	let cpu = process.cpuUsage();
	let lastLine = performance.now();
	const line = async (): Promise<string> => {
		const now = performance.now();
		const used = process.cpuUsage(cpu);
		cpu = process.cpuUsage();
		const seconds = (now - lastLine) / SECOND;
		lastLine = now;
		const sorted = [...latencies].sort((a, b) => a - b);
		const worst = [...freezes].sort((a, b) => b - a);
		let elements = 0;
		let shadows = 0;
		for (const element of Array.from(document.getElementsByTagName("*"))) {
			elements++;
			if (element.shadowRoot) {
				shadows++;
				elements += element.shadowRoot.querySelectorAll("*").length;
			}
		}

		const memory = process.memoryUsage();
		const counts = store()?.counts ?? {};
		latencies = [];
		freezes = [];
		return [
			new Date().toISOString(),
			`up ${round((now - started) / 60 / SECOND)}m`,
			`keys ${sorted.length} key→screen p50 ${round(percentile(sorted, 0.5))} p95 ${
				round(percentile(sorted, 0.95))
			} max ${round(sorted.at(-1) ?? 0)}ms`,
			`freezes ${worst.length} worst ${round(worst[0] ?? 0)}ms`,
			`cpu ${round((used.user + used.system) / SECOND / seconds)}ms/s`,
			`heap ${round(memory.heapUsed / 1e6)}MB rss ${round(memory.rss / 1e6)}MB`,
			`elements ${elements} shadow ${shadows} rows ${
				document.querySelectorAll(".row").length
			}`,
			...Object.entries(counts).map(([name, n]) => `${name} ${n}`),
		].join("  ");
	};

	const log = (text: string) =>
		mkdir(directory, {recursive: true, mode: 0o700})
			.then(() => appendFile(path, `${text}\n`))
			.catch(() => undefined);

	function slow(kind: string, from: Sample, to = sample(), note = ""): void {
		const wall = to.at - from.at;
		const cpu = to.cpu - from.cpu;
		void swapUsage().then((swapped) =>
			log(
				[
					new Date().toISOString(),
					`${kind} ${round(wall)}ms${note ? ` (${note})` : ""}`,
					`cpu ${round(cpu)}ms (${round((cpu / Math.max(wall, 1)) * 100)}%)`,
					`faults major ${to.major - from.major} minor ${to.minor - from.minor}`,
					`waits ${to.waits - from.waits}`,
					swapped,
				].filter(Boolean).join("  "),
			),
		);
	}

	const snapshot = async () => {
		if (!runtime) {
			return;
		}

		runtime.gc(true);
		const file = join(
			directory,
			`heap-${process.pid}-${new Date().toISOString().replace(/[:.]/g, "-")}.heapsnapshot`,
		);
		await mkdir(dirname(file), {recursive: true, mode: 0o700});
		await writeFile(file, runtime.generateHeapSnapshot("v8"), {mode: 0o600});
		await log(`${await line()}  snapshot ${file}`);
	};
	const onsignal = () => {
		void snapshot().catch(() => undefined);
	};
	process.on("SIGUSR2", onsignal);

	let profiling = false;
	const profile = async () => {
		const tools = await jsc;
		if (!tools || profiling) {
			return;
		}

		profiling = true;
		try {
			tools.startSamplingProfiler();
			tools.samplingProfilerStackTraces();
			await new Promise((resolve) => setTimeout(resolve, 15 * SECOND));
			const file = join(
				directory,
				`cpu-${process.pid}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
			);
			await writeFile(
				file,
				JSON.stringify(tools.samplingProfilerStackTraces()),
				{mode: 0o600},
			);
			await log(`${await line()}  profile ${file}`);
		} finally {
			profiling = false;
		}
	};
	const onprofile = () => {
		void profile().catch(() => undefined);
	};
	process.on("SIGUSR1", onprofile);

	const flags = [
		...process.execArgv,
		...Object.entries(process.env)
			.filter(([name]) => name.startsWith("BUN_JSC_"))
			.map(([name, value]) => `${name}=${value}`),
	];
	void log(
		[
			new Date().toISOString(),
			`start pid ${process.pid}`,
			...flags.length ? [`flags ${flags.join(" ")}`] : [],
		].join("  "),
	);
	const flush = setInterval(() => {
		void line().then(log);
	}, every);
	flush.unref();
	return () => {
		clearInterval(tick);
		clearInterval(flush);
		process.off("SIGUSR2", onsignal);
		process.off("SIGUSR1", onprofile);
		stdout.write = write;
		document.removeEventListener("keydown", onkeydown, true);
		void line().then(log);
	};
}
