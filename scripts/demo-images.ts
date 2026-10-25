// Draws the pictures in Ada's demo emails into fixtures/demo/images/.
// bun scripts/demo-images.ts
import {mkdir, writeFile} from "node:fs/promises";
import {deflateSync} from "node:zlib";

type Color = [number, number, number];
type Shade = Color | ((x: number, y: number) => Color);
// The signed distance to a shape's edge in CSS pixels, negative inside.
type Shape = (x: number, y: number) => number;

const OUT = new URL("../fixtures/demo/images/", import.meta.url);

class Picture {
	readonly pixels: Float32Array;
	readonly columns: number;
	readonly rows: number;
	readonly scale: number;

	constructor(width: number, height: number, scale: number, background: Shade) {
		this.scale = scale;
		this.columns = Math.round(width * scale);
		this.rows = Math.round(height * scale);
		this.pixels = new Float32Array(this.columns * this.rows * 3);
		this.fill(() => -1, background);
	}

	fill(shape: Shape, shade: Shade, alpha = 1): void {
		for (let row = 0; row < this.rows; row++) {
			for (let column = 0; column < this.columns; column++) {
				const x = (column + 0.5) / this.scale;
				const y = (row + 0.5) / this.scale;
				const cover = clamp(0.5 - shape(x, y) * this.scale) * alpha;
				if (cover <= 0) {
					continue;
				}

				const color = typeof shade === "function" ? shade(x, y) : shade;
				const at = (row * this.columns + column) * 3;
				for (let i = 0; i < 3; i++) {
					this.pixels[at + i] += (color[i] - this.pixels[at + i]) * cover;
				}
			}
		}
	}

	png(): Buffer {
		const stride = this.columns * 3 + 1;
		const raw = Buffer.alloc(stride * this.rows);
		for (let row = 0; row < this.rows; row++) {
			for (let i = 0; i < this.columns * 3; i++) {
				raw[row * stride + 1 + i] = Math.round(
					clamp(this.pixels[row * this.columns * 3 + i] / 255) * 255,
				);
			}
		}

		const header = Buffer.alloc(13);
		header.writeUInt32BE(this.columns, 0);
		header.writeUInt32BE(this.rows, 4);
		header.set([8, 2, 0, 0, 0], 8);
		return Buffer.concat([
			Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			chunk("IHDR", header),
			chunk("IDAT", deflateSync(raw, {level: 9})),
			chunk("IEND", Buffer.alloc(0)),
		]);
	}
}

const CRC = Array.from({length: 256}, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) {
		c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}

	return c >>> 0;
});

function chunk(type: string, data: Buffer): Buffer {
	const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
	let crc = 0xffffffff;
	for (const byte of body) {
		crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	}

	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const sum = Buffer.alloc(4);
	sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
	return Buffer.concat([length, body, sum]);
}

function clamp(n: number, low = 0, high = 1): number {
	return Math.min(high, Math.max(low, n));
}

function hex(code: string): Color {
	const n = parseInt(code.slice(1), 16);
	return [n >> 16, (n >> 8) & 0xff, n & 0xff];
}

function mix(a: Color, b: Color, t: number): Color {
	t = clamp(t);
	return [
		a[0] + (b[0] - a[0]) * t,
		a[1] + (b[1] - a[1]) * t,
		a[2] + (b[2] - a[2]) * t,
	];
}

function shadeBy(color: Color, amount: number): Color {
	return amount < 0
		? mix(color, [0, 0, 0], -amount)
		: mix(color, [255, 255, 255], amount);
}

function hash(x: number, y: number): number {
	const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
	return n - Math.floor(n);
}

function noise(x: number, y: number): number {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const fx = x - ix;
	const fy = y - iy;
	const sx = fx * fx * (3 - 2 * fx);
	const sy = fy * fy * (3 - 2 * fy);
	const top = hash(ix, iy) + (hash(ix + 1, iy) - hash(ix, iy)) * sx;
	const bottom =
		hash(ix, iy + 1) + (hash(ix + 1, iy + 1) - hash(ix, iy + 1)) * sx;
	return top + (bottom - top) * sy;
}

function vertical(stops: Array<[number, string]>): Shade {
	const colors = stops.map(([at, code]) => [at, hex(code)] as const);
	return (_x, y) => {
		for (let i = 1; i < colors.length; i++) {
			if (y <= colors[i][0] || i === colors.length - 1) {
				const [from, a] = colors[i - 1];
				const [to, b] = colors[i];
				return mix(a, b, (y - from) / (to - from));
			}
		}

		return colors[0][1];
	};
}

function radial(
	cx: number,
	cy: number,
	radius: number,
	inner: string,
	outer: string,
): Shade {
	return (x, y) =>
		mix(hex(inner), hex(outer), Math.hypot(x - cx, y - cy) / radius);
}

function circle(cx: number, cy: number, r: number): Shape {
	return (x, y) => Math.hypot(x - cx, y - cy) - r;
}

function ellipse(cx: number, cy: number, rx: number, ry: number): Shape {
	return (x, y) =>
		(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);
}

function box(
	cx: number,
	cy: number,
	halfWidth: number,
	halfHeight: number,
	radius = 0,
): Shape {
	return (x, y) => {
		const qx = Math.abs(x - cx) - halfWidth + radius;
		const qy = Math.abs(y - cy) - halfHeight + radius;
		return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
			Math.min(Math.max(qx, qy), 0) -
			radius;
	};
}

function segment(
	ax: number,
	ay: number,
	bx: number,
	by: number,
	r: number,
): Shape {
	return (x, y) => {
		const dx = bx - ax;
		const dy = by - ay;
		const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
		return Math.hypot(x - ax - dx * t, y - ay - dy * t) - r;
	};
}

function polyline(points: Array<[number, number]>, r: number): Shape {
	return union(
		...points.slice(1).map(([x, y], i) =>
			segment(points[i][0], points[i][1], x, y, r)),
	);
}

function polygon(points: Array<[number, number]>): Shape {
	return (x, y) => {
		let distance = Infinity;
		let inside = false;
		for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
			const [ax, ay] = points[j];
			const [bx, by] = points[i];
			distance = Math.min(distance, segment(ax, ay, bx, by, 0)(x, y));
			if (
				(by > y) !== (ay > y) && x < ((ax - bx) * (y - by)) / (ay - by) + bx
			) {
				inside = !inside;
			}
		}

		return inside ? -distance : distance;
	};
}

function gear(
	cx: number,
	cy: number,
	r: number,
	teeth: number,
	depth: number,
): Shape {
	return (x, y) => {
		const angle = Math.atan2(y - cy, x - cx);
		const tooth = clamp(Math.cos(angle * teeth) * 2.5, -1, 1);
		return (Math.hypot(x - cx, y - cy) - r - (depth * tooth) / 2) * 0.8;
	};
}

// The outline of something round lying along the x axis, as its half height
// at each x, like a mouthpiece or a mute seen from the side.
function profile(
	from: number,
	to: number,
	cy: number,
	half: (x: number) => number,
): Shape {
	return (x, y) =>
		Math.max(Math.abs(y - cy) - half(clamp(x, from, to)), from - x, x - to);
}

function union(...shapes: Shape[]): Shape {
	return (x, y) => Math.min(...shapes.map((shape) => shape(x, y)));
}

function subtract(shape: Shape, ...holes: Shape[]): Shape {
	return (x, y) => Math.max(shape(x, y), ...holes.map((hole) => -hole(x, y)));
}

function intersect(...shapes: Shape[]): Shape {
	return (x, y) => Math.max(...shapes.map((shape) => shape(x, y)));
}

function outline(shape: Shape, width: number): Shape {
	return (x, y) => Math.abs(shape(x, y)) - width / 2;
}

function rotate(shape: Shape, cx: number, cy: number, angle: number): Shape {
	const cos = Math.cos(-angle);
	const sin = Math.sin(-angle);
	return (x, y) =>
		shape(
			cx + (x - cx) * cos - (y - cy) * sin,
			cy + (x - cx) * sin + (y - cy) * cos,
		);
}

function shadow(picture: Picture, shape: Shape, alpha = 0.25): void {
	picture.fill((x, y) => shape(x, y) - 4, [0, 0, 0], alpha * 0.4);
	picture.fill(shape, [0, 0, 0], alpha);
}

// Brass, steel and the like: lit from above, darker toward the edges.
function metal(
	base: string,
	cy: number,
	half: number | ((x: number) => number),
): Shade {
	const color = hex(base);
	return (x, y) => {
		const h = typeof half === "function" ? half(x) : half;
		const t = (y - cy) / Math.max(h, 1);
		const light =
			0.45 * Math.exp(-((t + 0.35) ** 2) * 9) - 0.35 * Math.max(t, 0) ** 2;
		return shadeBy(color, light + (noise(x / 3, y / 3) - 0.5) * 0.05);
	};
}

function stars(
	width: number,
	height: number,
	count: number,
	seed: number,
): Shape {
	const points = Array.from(
		{length: count},
		(_, i) => [
			hash(i, seed) * width,
			hash(seed, i) * height,
			0.6 + hash(i, i + seed) ** 3 * 1.6,
		],
	);
	return (x, y) => {
		let d = Infinity;
		for (const [sx, sy, r] of points) {
			d = Math.min(d, Math.hypot(x - sx, y - sy) - r);
		}

		return d;
	};
}

function furlongMasthead(): Picture {
	const picture = new Picture(
		600,
		232,
		0.5,
		vertical([
			[0, "#1d3557"],
			[95, "#7a4e7f"],
			[150, "#f4a261"],
			[170, "#ffd6a0"],
		]),
	);
	picture.fill(circle(450, 158, 44), hex("#ffe08a"), 0.35);
	picture.fill(circle(450, 158, 34), hex("#ffd166"));
	picture.fill((x, y) => 160 + Math.sin(x / 90) * 4 - y, (x, y) =>
		mix(
			hex(Math.floor((x + (y - 160) * 1.6) / 70) % 2 ? "#2d6a4f" : "#357a5b"),
			hex("#1b4332"),
			(y - 160) / 72,
		),
	);
	picture.fill(segment(0, 176, 600, 176, 2.5), hex("#f8f9fa"));
	for (let x = 20; x < 600; x += 60) {
		picture.fill(segment(x, 176, x, 196, 2.5), hex("#e9ecef"));
	}

	const horse: Color = hex("#15110e");
	picture.fill(ellipse(255, 150, 58, 21), horse);
	picture.fill(
		polygon([[288, 138], [322, 101], [340, 106], [312, 156]]),
		horse,
	);
	picture.fill(
		polygon([
			[318, 96],
			[334, 92],
			[364, 108],
			[362, 118],
			[338, 116],
			[322, 110],
		]),
		horse,
	);
	picture.fill(polygon([[322, 96], [326, 84], [332, 95]]), horse);
	for (const leg of [
		segment(300, 158, 340, 176, 5),
		segment(340, 176, 352, 168, 4),
		segment(292, 162, 322, 192, 5),
		segment(322, 192, 334, 190, 4),
		segment(212, 156, 182, 178, 6),
		segment(182, 178, 160, 172, 4),
		segment(222, 160, 204, 196, 5),
		segment(204, 196, 192, 200, 4),
	]) {
		picture.fill(leg, horse);
	}

	picture.fill(polyline([[200, 140], [180, 146], [162, 160]], 4), horse);
	picture.fill(segment(258, 120, 286, 110, 9), hex("#e63946"));
	picture.fill(segment(268, 122, 288, 134, 4), hex("#f8f9fa"));
	picture.fill(circle(294, 99, 7), hex("#f2c6a0"));
	picture.fill(
		intersect(circle(294, 96, 8), (_x, y) => y - 97),
		hex("#ffd166"),
	);
	return picture;
}

function meridianMasthead(): Picture {
	const picture = new Picture(
		564,
		150,
		0.5,
		vertical([[0, "#0b132b"], [150, "#283a63"]]),
	);
	picture.fill(stars(564, 150, 90, 7), (x, y) =>
		mix(hex("#9fb3d9"), hex("#ffffff"), hash(x, y)));
	picture.fill(outline(circle(282, 640, 560), 2), hex("#5bc0be"));
	picture.fill(
		subtract(circle(80, 52, 22), circle(91, 45, 20)),
		hex("#f1faee"),
	);
	const iron: Color = hex("#0a0f1e");
	picture.fill(segment(458, 112, 520, 74, 7), iron);
	picture.fill(segment(520, 74, 532, 67, 9), iron);
	picture.fill(polyline([[488, 96], [470, 150]], 2), iron);
	picture.fill(polyline([[488, 96], [508, 150]], 2), iron);
	picture.fill(polyline([[488, 96], [490, 150]], 2), iron);
	return picture;
}

function jupiterSketch(): Picture {
	const paper = hex("#f3efe4");
	const picture = new Picture(564, 340, 0.5, (x, y) =>
		shadeBy(paper, (noise(x / 4, y / 4) - 0.5) * 0.06));
	const cx = 210;
	const cy = 170;
	picture.fill(circle(cx, cy, 112), (x, y) => {
		const band = Math.sin((y - cy) / 9.5) * 0.5 + Math.sin((y - cy) / 23) * 0.4;
		const limb = Math.hypot(x - cx, y - cy) / 112;
		const hatch = (x + y) % 7 < 2 ? -0.12 : 0;
		const gray = 0.78 - band * 0.12 - limb ** 3 * 0.35 + hatch;
		return mix([40, 40, 40], paper, gray);
	});
	picture.fill(outline(ellipse(250, 212, 24, 13), 2.5), hex("#5a5a5a"));
	picture.fill(ellipse(250, 212, 22, 11), hex("#9a9a9a"), 0.6);
	picture.fill(outline(circle(cx, cy, 112), 2.5), hex("#4a4a4a"));
	for (const [x, r] of [[370, 6], [418, 5], [462, 7], [520, 5]]) {
		picture.fill(circle(x, cy + (x % 3) * 3, r), hex("#d4d0c4"));
		picture.fill(outline(circle(x, cy + (x % 3) * 3, r), 2), hex("#4a4a4a"));
	}

	picture.fill(segment(340, 300, 540, 300, 1), hex("#8a857a"), 0.6);
	return picture;
}

function orrery(): Picture {
	const picture = new Picture(
		600,
		360,
		0.5,
		radial(300, 190, 420, "#6b4423", "#140b05"),
	);
	const brass = hex("#c9a227");
	const cx = 300;
	const cy = 178;
	picture.fill(ellipse(300, 330, 92, 16), hex("#3a2410"));
	picture.fill(ellipse(300, 322, 74, 14), metal("#8a6d1f", 322, 14));
	picture.fill(box(300, 270, 6, 52), (x) =>
		shadeBy(brass, -Math.abs(x - 300) / 12),
	);
	const planets: Array<[number, number, string, number]> = [
		[62, 0.6, "#9e9e9e", 7],
		[112, 2.6, "#e8d8a8", 10],
		[166, 5.4, "#4f86c6", 11],
		[226, 3.7, "#c1440e", 9],
		[284, 0.2, "#d8b56a", 15],
	];
	for (const [rx] of planets) {
		picture.fill(outline(ellipse(cx, cy, rx, rx * 0.34), 1.5), brass, 0.7);
	}

	picture.fill(circle(cx, cy, 70), hex("#ffcc4d"), 0.12);
	picture.fill(circle(cx, cy, 44), hex("#ffcc4d"), 0.2);
	for (const [rx, angle, color, r] of planets) {
		const px = cx + Math.cos(angle) * rx;
		const py = cy + Math.sin(angle) * rx * 0.34;
		picture.fill(segment(cx, cy, px, py, 1.4), brass);
		picture.fill(segment(px, py, px, py - r - 10, 1.4), brass);
		const top = py - r - 10;
		picture.fill(
			circle(px, top, r),
			radial(px - r / 3, top - r / 3, r * 2, "#ffffff", color),
		);
		picture.fill(circle(px, top, r), hex(color), 0.55);
		if (rx === 284) {
			picture.fill(
				outline(ellipse(px, top, r * 2, r * 0.6), 3),
				hex("#e9d9a6"),
			);
		}
	}

	picture.fill(
		circle(cx, cy, 26),
		radial(cx - 8, cy - 8, 40, "#fff3b0", "#f4a300"),
	);
	return picture;
}

function shopFront(): Picture {
	const brick = hex("#8a4f3a");
	const picture = new Picture(612, 320, 0.5, (x, y) => {
		const row = Math.floor(y / 12);
		const mortar = y % 12 < 1.5 || (x + (row % 2) * 16) % 32 < 1.5;
		return mortar
			? hex("#c9b8a6")
			: shadeBy(
				brick,
				(hash(Math.floor((x + (row % 2) * 16) / 32), row) - 0.5) * 0.25,
			);
	});
	const green = hex("#2f4f4f");
	const gold = hex("#d4af37");
	picture.fill(box(306, 180, 236, 130), green);
	picture.fill(box(306, 78, 226, 22, 3), hex("#24403f"));
	picture.fill(outline(box(306, 78, 220, 17, 3), 1.5), gold);
	picture.fill(box(250, 80, 4, 10), hex("#f3e9d2"));
	picture.fill(ellipse(250, 66, 3, 5), hex("#ffb703"));
	picture.fill(box(362, 80, 10, 9, 2), gold);
	picture.fill(box(362, 80, 14, 2), hex("#a8842a"));
	picture.fill(segment(368, 72, 384, 64, 1), gold);

	picture.fill(polygon([[92, 104], [340, 104], [352, 128], [80, 128]]), (x) =>
		hex(Math.floor(x / 22) % 2 ? "#f3e9d2" : "#b5332e"),
	);
	picture.fill(
		box(214, 206, 112, 76),
		vertical([[130, "#ffe7a8"], [282, "#f2a541"]]),
	);
	for (const shelf of [190, 244]) {
		picture.fill(box(214, shelf, 104, 2.5), hex("#6b3e1f"));
		for (let x = 128; x < 310; x += 26) {
			const h = 10 + hash(x, shelf) * 14;
			picture.fill(box(x, shelf - 2.5 - h / 2, 4.5, h / 2), hex("#fbf5e6"));
			picture.fill(ellipse(x, shelf - 8 - h, 2.5, 4), hex("#ff8c1a"));
		}
	}

	picture.fill(segment(214, 130, 214, 282, 3), green);
	picture.fill(segment(102, 168, 326, 168, 2), green);
	picture.fill(box(214, 206, 112, 76), [255, 255, 255], 0);
	picture.fill(outline(box(214, 206, 112, 76), 6), green);

	picture.fill(
		box(436, 214, 66, 96),
		vertical([[118, "#4a2c14"], [310, "#7a4a1e"]]),
	);
	picture.fill(
		polygon([[370, 314], [502, 314], [560, 320], [330, 320]]),
		hex("#ffcf70"),
		0.55,
	);
	picture.fill(
		polygon([[454, 118], [502, 112], [502, 316], [454, 306]]),
		hex("#3e6b67"),
	);
	picture.fill(
		outline(polygon([[462, 132], [494, 128], [494, 200], [462, 202]]), 2),
		hex("#24403f"),
	);
	picture.fill(
		outline(polygon([[462, 220], [494, 220], [494, 296], [462, 290]]), 2),
		hex("#24403f"),
	);
	picture.fill(circle(464, 212, 3), gold);
	picture.fill(box(456, 310, 8, 5, 1), hex("#5a3d2b"));
	picture.fill(outline(box(436, 214, 66, 96), 6), green);
	return picture;
}

function mouthpiece(silver: boolean, rim: number, length: number): Picture {
	const picture = new Picture(250, 250, 1, hex("#f1e9d8"));
	const cy = 128;
	const start = 125 - length / 2;
	const end = start + length;
	const half = (x: number): number => {
		const t = x - start;
		if (t < 10) {
			return rim;
		}

		if (t < 36) {
			return rim - (rim - rim * 0.32) * Math.sin(((t - 10) / 26) * Math.PI / 2);
		}

		return rim * 0.32 - ((t - 36) / (length - 36)) * rim * 0.1;
	};
	shadow(picture, ellipse(125, cy + rim + 3, length / 2 + 4, 5), 0.18);
	const shape = profile(start, end, cy, half);
	picture.fill(shape, metal(silver ? "#c7ccd1" : "#c9a227", cy, half));
	picture.fill(outline(shape, 1.2), hex(silver ? "#6b7178" : "#7a5c12"), 0.8);
	picture.fill(
		segment(start + 3, cy - rim + 4, start + 3, cy + rim - 4, 1.4),
		hex(silver ? "#8b9198" : "#8f6c16"),
	);
	return picture;
}

function straightMute(): Picture {
	const picture = new Picture(250, 250, 1, hex("#f1e9d8"));
	const cy = 125;
	const half = (x: number): number =>
		x < 172
			? 14 + ((x - 40) / 132) * 44
			: 58 * Math.sqrt(Math.max(0, 1 - ((x - 172) / 34) ** 2));
	shadow(picture, ellipse(122, cy + 60, 86, 6), 0.18);
	const shape = profile(40, 206, cy, half);
	picture.fill(shape, metal("#b8bec4", cy, half));
	picture.fill(outline(shape, 1.2), hex("#6b7178"), 0.8);
	for (const offset of [-1, 1]) {
		picture.fill(
			rotate(
				box(70, cy + offset * 23, 16, 3.5, 1.5),
				70,
				cy + offset * 23,
				offset * 0.33,
			),
			hex("#a0703c"),
		);
	}

	picture.fill(ellipse(40, cy, 4, 14), hex("#2b2b2b"));
	return picture;
}

function valveOil(): Picture {
	const picture = new Picture(250, 250, 1, hex("#f1e9d8"));
	shadow(picture, ellipse(125, 214, 52, 8), 0.2);
	const amber = hex("#b5651d");
	const bottle = union(
		box(125, 158, 40, 54, 12),
		box(125, 92, 14, 14, 3),
		ellipse(125, 106, 40, 14),
	);
	picture.fill(bottle, (x) => shadeBy(amber, 0.25 - Math.abs(x - 112) / 60));
	picture.fill(segment(100, 120, 100, 196, 3), [255, 255, 255], 0.35);
	picture.fill(box(125, 66, 18, 14, 3), (x) =>
		shadeBy(hex("#1f1f1f"), 0.2 - Math.abs(x - 120) / 80),
	);
	picture.fill(box(125, 162, 34, 28, 2), hex("#fff8e7"));
	picture.fill(outline(box(125, 162, 30, 24, 1), 1.2), hex("#7a5c12"));
	picture.fill(
		union(circle(125, 166, 9), polygon([[117, 162], [133, 162], [125, 146]])),
		hex("#c9a227"),
	);
	return picture;
}

function crackedCog(): Picture {
	const wood = hex("#4a3320");
	const picture = new Picture(596, 336, 0.5, (x, y) =>
		shadeBy(
			wood,
			(noise(x / 80, y / 6) - 0.5) * 0.35 +
			Math.sin(y / 3 + noise(x / 40, y / 20) * 6) * 0.04,
		));
	const cx = 232;
	const cy = 168;
	const cog = subtract(
		gear(cx, cy, 112, 14, 22),
		circle(cx, cy, 30),
		...Array.from(
			{length: 5},
			(_, i) =>
				circle(
					cx + Math.cos(i * 1.2566 + 0.3) * 70,
					cy + Math.sin(i * 1.2566 + 0.3) * 70,
					22,
				),
		),
	);
	shadow(picture, (x, y) => cog(x - 10, y - 12), 0.4);
	picture.fill(cog, (x, y) => {
		const light = 0.3 - Math.hypot(x - cx + 50, y - cy + 50) / 300;
		return shadeBy(hex("#c9a227"), light + (noise(x / 5, y / 5) - 0.5) * 0.12);
	});
	picture.fill(outline(circle(cx, cy, 40), 3), hex("#8f6c16"));
	picture.fill(outline(cog, 1.5), hex("#6e5210"));
	picture.fill(
		intersect(
			polyline([
				[cx + 30, cy - 4],
				[cx + 54, cy - 18],
				[cx + 66, cy - 8],
				[cx + 88, cy - 30],
				[cx + 104, cy - 26],
				[cx + 128, cy - 44],
			], 2.2),
			(x, y) => cog(x, y) + 0.5,
		),
		hex("#24170a"),
	);
	const pin = segment(408, 262, 540, 222, 9);
	shadow(picture, (x, y) => pin(x - 8, y - 8), 0.4);
	picture.fill(pin, (x, y) => {
		const across = ((x - 408) * 40 + (y - 262) * 132) / 138 / 40;
		return shadeBy(hex("#9aa3ab"), 0.5 - Math.abs(across + 0.3) * 1.2);
	});
	picture.fill(
		circle(548, 219, 15),
		radial(543, 214, 26, "#e9eef2", "#5f6870"),
	);
	return picture;
}

function fern(
	picture: Picture,
	x: number,
	y: number,
	angle: number,
	length: number,
): void {
	const at = (t: number): [number, number] => {
		const bend = Math.sin(t * 1.4) * 0.35;
		return [
			x + Math.cos(angle + bend * t) * length * t,
			y + Math.sin(angle + bend * t) * length * t,
		];
	};
	const green = hex("#5f8a45");
	picture.fill(
		polyline(Array.from({length: 13}, (_, i) => at(i / 12)), 1.4),
		hex("#4d6b35"),
	);
	for (let i = 2; i < 30; i++) {
		const t = i / 30;
		const [px, py] = at(t);
		const [nx, ny] = at(t + 0.01);
		const along = Math.atan2(ny - py, nx - px);
		const size = Math.sin(Math.PI * (1 - t) ** 0.8) * length * 0.13 + 2;
		for (const side of [-1, 1]) {
			const turn = along + side * 1.15;
			const lx = px + Math.cos(turn) * size * 0.55;
			const ly = py + Math.sin(turn) * size * 0.55;
			picture.fill(
				rotate(
					ellipse(lx, ly, size * 0.55, Math.max(size * 0.16, 1.5)),
					lx,
					ly,
					turn,
				),
				shadeBy(green, (hash(i, side) - 0.5) * 0.25),
			);
		}
	}
}

function fernNotebook(): Picture {
	const picture = new Picture(600, 340, 0.5, (x, y) =>
		shadeBy(hex("#b89a6a"), (noise(x / 90, y / 5) - 0.5) * 0.2));
	const page = hex("#fbf6e9");
	shadow(picture, box(306, 178, 272, 144, 6), 0.3);
	picture.fill(box(300, 172, 272, 144, 6), (x, y) => {
		const spine = Math.exp(-(((x - 300) / 22) ** 2)) * 0.25;
		const ruled = y > 60 && (y - 60) % 18 < 1.2 ? 0.08 : 0;
		const tinted = ruled ? mix(page, hex("#9db4d6"), 0.5) : page;
		return shadeBy(tinted, -spine - ruled * 0.4);
	});
	picture.fill(segment(300, 30, 300, 314, 0.8), hex("#c7bca4"));
	fern(picture, 380, 280, -1.2, 230);
	fern(picture, 120, 270, -1.0, 150);
	fern(picture, 210, 290, -1.5, 110);
	picture.fill(
		rotate(box(470, 296, 80, 5, 2), 470, 296, -0.12),
		hex("#2e5e4e"),
	);
	picture.fill(
		rotate(polygon([[550, 301], [566, 296], [550, 291]]), 470, 296, -0.12),
		hex("#e8c9a0"),
	);
	picture.fill(
		rotate(polygon([[561, 297.5], [566, 296], [561, 294.5]]), 470, 296, -0.12),
		hex("#333333"),
	);
	return picture;
}

function clockworkPoster(): Picture {
	const picture = new Picture(
		68,
		96,
		3,
		vertical([[0, "#7a1f45"], [96, "#3d0f24"]]),
	);
	const gold = hex("#e0b84f");
	picture.fill(outline(box(34, 48, 29, 43, 2), 1.2), gold);
	picture.fill(subtract(gear(34, 42, 15, 10, 4), circle(34, 42, 7)), gold);
	picture.fill(segment(34, 42, 34, 33, 1), gold);
	picture.fill(segment(34, 42, 40, 45, 1), gold);
	picture.fill(circle(34, 42, 1.6), gold);
	const sky = stars(54, 16, 8, 3);
	picture.fill((x, y) => sky(x - 7, y - 6), hex("#f5e6b8"));
	picture.fill(box(34, 76, 18, 1.5), gold);
	picture.fill(box(34, 82, 12, 1.2), hex("#f5e6b8"), 0.8);
	return picture;
}

function loom(): Picture {
	const picture = new Picture(168, 110, 2, hex("#efe3c8"));
	const wood = hex("#7a4b26");
	for (let i = 0; i < 7; i++) {
		picture.fill(box(28 + i * 18.5, 14, 7, 6, 1), hex("#fbf3dd"));
		for (const [dx, dy] of [[-3, -2], [2, 1], [-1, 3]]) {
			if (hash(i, dx) > 0.35) {
				picture.fill(circle(28 + i * 18.5 + dx, 14 + dy, 1), hex("#5a4632"));
			}
		}
	}

	picture.fill(box(84, 66, 62, 34), (x, y) => {
		const diamond =
			(Math.abs(((x - 84) % 24 + 24) % 24 - 12) +
				Math.abs(((y - 66) % 24 + 24) % 24 - 12)) < 9;
		const thread = x % 3 < 1.2 ? 0.12 : 0;
		return shadeBy(hex(diamond ? "#b23a48" : "#2b4c7e"), thread);
	});
	picture.fill(box(84, 28, 70, 4, 1), wood);
	picture.fill(box(84, 104, 70, 4, 1), wood);
	picture.fill(box(16, 64, 4, 44, 1), wood);
	picture.fill(box(152, 64, 4, 44, 1), wood);
	return picture;
}

function letter(): Picture {
	const picture = new Picture(168, 110, 2, (x, y) =>
		shadeBy(hex("#6b4a2f"), (noise(x / 40, y / 3) - 0.5) * 0.25));
	const envelope = rotate(box(80, 58, 54, 34, 2), 80, 58, -0.08);
	shadow(picture, (x, y) => envelope(x - 3, y - 4), 0.35);
	picture.fill(envelope, hex("#f4ead2"));
	picture.fill(
		rotate(polyline([[26, 24], [80, 62], [134, 24]], 0.8), 80, 58, -0.08),
		hex("#b8a888"),
	);
	picture.fill(circle(82, 62, 9), radial(79, 59, 14, "#d64545", "#7a1414"));
	picture.fill(rotate(ellipse(132, 52, 30, 5), 132, 52, -0.9), hex("#fafafa"));
	picture.fill(
		rotate(segment(110, 80, 156, 22, 0.7), 132, 52, 0),
		hex("#9a9a9a"),
	);
	return picture;
}

function engineDinner(): Picture {
	const picture = new Picture(168, 110, 2, hex("#7a1f2b"));
	picture.fill(box(84, 70, 84, 40), (x, y) =>
		shadeBy(hex("#f6f1e7"), (x + y) % 12 < 1 ? -0.05 : 0));
	picture.fill(circle(84, 68, 30), hex("#ffffff"));
	picture.fill(outline(circle(84, 68, 24), 1), hex("#d8d2c4"));
	picture.fill(subtract(gear(84, 68, 15, 10, 5), circle(84, 68, 5)), (x, y) =>
		shadeBy(hex("#c9a227"), 0.25 - Math.hypot(x - 78, y - 62) / 40));
	picture.fill(segment(40, 48, 40, 92, 1.6), hex("#a8aeb4"));
	for (const dx of [-3, 0, 3]) {
		picture.fill(segment(40 + dx, 40, 40 + dx, 50, 0.7), hex("#a8aeb4"));
	}

	picture.fill(segment(128, 40, 128, 92, 1.6), hex("#a8aeb4"));
	picture.fill(ellipse(129.5, 50, 2.5, 10), hex("#c4c9ce"));
	picture.fill(box(150, 48, 3, 14), hex("#fbf5e6"));
	picture.fill(ellipse(150, 30, 2.2, 4), hex("#ffb703"));
	picture.fill(circle(150, 30, 10), hex("#ffd166"), 0.2);
	return picture;
}

function owl(): Picture {
	const picture = new Picture(350, 262, 0.75, hex("#ffffff"));
	const feathers = hex("#4a5d8a");
	picture.fill(segment(70, 236, 290, 236, 7), hex("#7a5230"));
	picture.fill(ellipse(175, 160, 78, 82), feathers);
	picture.fill(polygon([[110, 96], [116, 54], [146, 86]]), feathers);
	picture.fill(polygon([[240, 96], [234, 54], [204, 86]]), feathers);
	picture.fill(ellipse(175, 182, 50, 54), hex("#c9d3e6"));
	for (let row = 0; row < 3; row++) {
		for (let i = -1; i <= 1; i++) {
			const x = 175 + i * 22 + (row % 2) * 11 - 5;
			const y = 172 + row * 22;
			picture.fill(
				polyline([[x - 7, y - 3], [x, y + 3], [x + 7, y - 3]], 1.6),
				hex("#8d9cbc"),
			);
		}
	}

	picture.fill(rotate(ellipse(266, 104, 18, 46), 266, 104, 0.5), feathers);
	picture.fill(
		rotate(ellipse(96, 170, 16, 44), 96, 170, 0.2),
		shadeBy(feathers, -0.15),
	);
	for (const x of [143, 207]) {
		picture.fill(circle(x, 118, 30), hex("#ffffff"));
		picture.fill(outline(circle(x, 118, 30), 4), hex("#36456b"));
		picture.fill(circle(x + 4, 120, 13), hex("#1b1f2a"));
		picture.fill(circle(x + 8, 114, 4.5), hex("#ffffff"));
	}

	picture.fill(polygon([[166, 140], [184, 140], [175, 158]]), hex("#f4a300"));
	for (const x of [150, 200]) {
		picture.fill(
			union(
				segment(x - 8, 236, x - 6, 228, 3),
				segment(x, 238, x, 228, 3),
				segment(x + 8, 236, x + 6, 228, 3),
			),
			hex("#f4a300"),
		);
	}

	return picture;
}

const IMAGES: Record<string, () => Picture> = {
	"furlong-masthead.png": furlongMasthead,
	"meridian-masthead.png": meridianMasthead,
	"jupiter-sketch.png": jupiterSketch,
	"orrery.png": orrery,
	"tallow-shop-front.png": shopFront,
	"cornet-mouthpiece.png": () => mouthpiece(false, 34, 150),
	"trombone-mouthpiece.png": () => mouthpiece(true, 44, 176),
	"straight-mute.png": straightMute,
	"valve-oil.png": valveOil,
	"cracked-cog.png": crackedCog,
	"fern-notebook.png": fernNotebook,
	"clockwork-heiress.png": clockworkPoster,
	"reading-room-loom.png": loom,
	"reading-room-letter.png": letter,
	"reading-room-dinner.png": engineDinner,
	"codeforge-owl.png": owl,
};

await mkdir(OUT, {recursive: true});
const only = process.argv.slice(2);
for (const [name, draw] of Object.entries(IMAGES)) {
	if (!only.length || only.includes(name)) {
		await writeFile(new URL(name, OUT), draw().png());
		console.info(name);
	}
}
