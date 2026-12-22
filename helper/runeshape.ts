// F7 in Path of Exile 2 copies a hovered rare item and shows its price card, or reads the Runeshape Combinations panel with
// Windows OCR and lists its rewards by value beside it. A second F7 on the same item, or a click on the card's button,
// opens the official trade site with a search for similar items.
// Exchange prices come from poe.ninja through the server. poe.ninja has no gem prices, so the server shares the trade
// prices that helpers found in the last hour. For the rest, this PC asks GGG's trade API, the way desktop trade tools do,
// and shares what it finds. A rare item gets its price the same way: one search for items that are at least as good,
// and one fetch of the cheapest. Those listings go to the owner's own check, and no other player sees them.
import { type ChildProcess, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import {
	type Check,
	card,
	carried,
	defaults,
	type Filters,
	type Item,
	type Live,
	type Offer,
	offer,
	readItem,
	tradeIds,
	tradeLink
} from '../workers/src/companion/price.ts'
import { readRewards } from '../workers/src/companion/runeshape.ts'
import { waystoneTag } from '../workers/src/companion/waystones.ts'
import { BLACK, SEMIBOLD } from './cinzel.ts'
import type { Estimate } from './stashsage.ts'

type Line = { text: string; left: number; top: number; right: number; bottom: number }
/** The game window on screen, the OCR scale and the OCR lines in scaled image pixels. */
type Scan = { left: number; top: number; width: number; height: number; scale: number; lines: Line[] }
/** The text one Ctrl+C copied from a hovered rare item, or why F7 used none, with the cursor and a text height. */
type Copied = { item?: string; skip?: string; x: number; y: number; size: number }
type Query = <T>(procedure: string, input?: unknown) => Promise<T>
type Prices = { league: string; prices: { name: string; value: number }[] }
type Stat = { id: string; text: string }
type Listing = { listing?: { price?: { amount: number; currency: string } } } | null

const TRADE = 'https://www.pathofexile.com/api/trade2'
// Every reward with a poe.ninja price is in one of these.
const CATEGORIES = ['Currency', 'Runes', 'Verisium', 'Expedition', 'UncutGems', 'Ritual']
// The trade site's codes for the currencies of an ask, with their poe.ninja names. An ask in exalted orbs needs no rate.
const CURRENCY: Record<string, string> = {
	divine: 'divine orb',
	chaos: 'chaos orb',
	regal: 'regal orb',
	alch: 'orb of alchemy',
	aug: 'orb of augmentation',
	transmute: 'orb of transmutation',
	vaal: 'vaal orb',
	annul: 'orb of annulment',
	mirror: 'mirror of kalandra'
}

// Windows caps a command line at 32,767 characters, so the command only reads the script below from its first input line.
// Progress records would reach stderr as CLIXML, so they are off before the first cmdlet runs.
const BOOT =
	"$ProgressPreference = 'SilentlyContinue'; " +
	'$reader = New-Object IO.StreamReader -ArgumentList ([Console]::OpenStandardInput()), ([Text.Encoding]::UTF8); ' +
	'Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($reader.ReadLine())))'

// Watches F7 while Path of Exile 2 has focus. It prints a hovered rare item's text, or else the OCR lines of the window, as JSON.
// Each JSON line on stdin redraws the popups, or hides them when it has none. It prints "hidden" when the player hides them
// and "trade" when the player clicks Search trade.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.Runtime.WindowsRuntime
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// A part of the card that takes a click is its own small window. The rest of the overlay lets clicks through.
public class Click : Form {
	public float Zoom;
	public Click() {
		FormBorderStyle = FormBorderStyle.None;
		StartPosition = FormStartPosition.Manual;
		ShowInTaskbar = false;
		TopMost = true;
		DoubleBuffered = true;
		Cursor = Cursors.Hand;
	}
	protected override bool ShowWithoutActivation { get { return true; } }
	protected override CreateParams CreateParams {
		get { CreateParams p = base.CreateParams; p.ExStyle |= 0x08000088; return p; }
	}
	// WM_MOUSEACTIVATE answers MA_NOACTIVATE, so a click leaves the game in front.
	protected override void WndProc(ref Message m) {
		if (m.Msg == 0x21) { m.Result = (IntPtr)3; return; }
		base.WndProc(ref m);
	}
}

// The Search trade button.
public class Hit : Click {
	public Action Pressed;
	bool hot;
	protected override void OnPaint(PaintEventArgs e) { Overlay.Ruby(e.Graphics, 0, 0, Width, Height, Zoom, hot); }
	protected override void OnMouseEnter(EventArgs e) { hot = true; Invalidate(); }
	protected override void OnMouseLeave(EventArgs e) { hot = false; Invalidate(); }
	protected override void OnMouseDown(MouseEventArgs e) { if (Pressed != null) Pressed(); }
}

// The filters of the trade search, one check box each. A click turns a filter on or off.
public class Picks : Click {
	public List<string[]> Rows = new List<string[]>();
	// The place of this window on the card and the size of the card, so its background continues the card's.
	public Rectangle Place;
	public Size Whole;
	public Action<int> Pressed;
	int hot = -1;
	protected override void OnPaint(PaintEventArgs e) {
		Overlay.Backdrop(e.Graphics, -Place.X, -Place.Y, Whole.Width, Whole.Height);
		Overlay.Checks(e.Graphics, Rows, 0, 0, Width, Zoom, hot);
	}
	protected override void OnMouseMove(MouseEventArgs e) {
		int at = Overlay.CheckAt(Rows.Count, e.X, e.Y, Width, Zoom);
		if (at != hot) { hot = at; Invalidate(); }
	}
	protected override void OnMouseLeave(EventArgs e) { hot = -1; Invalidate(); }
	protected override void OnMouseDown(MouseEventArgs e) {
		int at = Overlay.CheckAt(Rows.Count, e.X, e.Y, Width, Zoom);
		if (at < 0) return;
		// The box changes at once. The helper then draws the card again with the new search.
		Rows[at][0] = Rows[at][0] == "1" ? "0" : "1";
		Invalidate();
		if (Pressed != null) Pressed(at);
	}
}

public class Overlay : Form {
	// One popup: a ledger mark, or the price card with the lines that fill it.
	class Item {
		public bool Card, Trade;
		public string Tone, Text, Lead, Age, Price, Source, Wait, Error;
		public string[] Head, Own;
		public List<string[]> Rows = new List<string[]>();
		// The filters of the trade search: "1" or "0" for on, the name and the least value.
		public List<string[]> Picks = new List<string[]>();
		public int Right, Top, Size;
		public Rectangle Box, Button, Grid;
	}
	readonly List<Item> items = new List<Item>();
	readonly Hit hit = new Hit();
	readonly Picks picks = new Picks();
	bool clicked;
	int toggled = -1;
	static readonly List<PrivateFontCollection> loaded = new List<PrivateFontCollection>();
	static readonly Dictionary<string, Font> faces = new Dictionary<string, Font>();
	static readonly StringFormat line = Typographic();
	static FontFamily cinzel, black;

	public Overlay() {
		FormBorderStyle = FormBorderStyle.None;
		StartPosition = FormStartPosition.Manual;
		ShowInTaskbar = false;
		TopMost = true;
		// Pixels in this color are see-through, so only the popups cover the game.
		BackColor = TransparencyKey = Color.FromArgb(255, 0, 255);
		DoubleBuffered = true;
		hit.Owner = this;
		hit.Pressed = delegate { clicked = true; };
		picks.Owner = this;
		picks.Pressed = delegate(int at) { toggled = at; };
	}
	// The game keeps focus and every click: topmost, tool window, no activation, click-through.
	protected override bool ShowWithoutActivation { get { return true; } }
	protected override CreateParams CreateParams {
		get { CreateParams p = base.CreateParams; p.ExStyle |= 0x080000A8; return p; }
	}
	protected override void OnVisibleChanged(EventArgs e) {
		base.OnVisibleChanged(e);
		if (!Visible) { hit.Hide(); picks.Hide(); }
	}
	// True once after each click on Search trade.
	public bool TakeClick() { bool was = clicked; clicked = false; return was; }
	// The filter that a click turned on or off, once, or -1.
	public int TakeToggle() { int was = toggled; toggled = -1; return was; }

	// Windows has no Cinzel, the display face of the website, so the helper sends the font files.
	public static void UseFonts(byte[] semibold, byte[] heavy) { cinzel = Read(semibold); black = Read(heavy); }
	static FontFamily Read(byte[] data) {
		PrivateFontCollection fonts = new PrivateFontCollection();
		// The collection reads this memory for as long as it lives.
		IntPtr memory = Marshal.AllocCoTaskMem(data.Length);
		Marshal.Copy(data, 0, memory, data.Length);
		fonts.AddMemoryFont(memory, data.Length);
		loaded.Add(fonts);
		return fonts.Families[0];
	}
	// d is Cinzel SemiBold, b is Cinzel Black, s and i are the serif of the website on Windows, k is for key caps.
	static Font Face(char kind, float px) {
		px = Math.Max(px, 9);
		string key = kind + px.ToString("0.0");
		Font font;
		if (faces.TryGetValue(key, out font)) return font;
		FontFamily family = kind == 'd' ? cinzel : kind == 'b' ? (black ?? cinzel) : null;
		if (family != null) font = new Font(family, px, family.IsStyleAvailable(FontStyle.Regular) ? FontStyle.Regular : FontStyle.Bold, GraphicsUnit.Pixel);
		else if (kind == 'k') font = new Font("Segoe UI Semibold", px, GraphicsUnit.Pixel);
		else font = new Font("Palatino Linotype", px, kind == 'i' ? FontStyle.Italic : kind == 's' ? FontStyle.Regular : FontStyle.Bold, GraphicsUnit.Pixel);
		faces[key] = font;
		return font;
	}
	static StringFormat Typographic() {
		StringFormat format = new StringFormat(StringFormat.GenericTypographic);
		format.FormatFlags |= StringFormatFlags.MeasureTrailingSpaces | StringFormatFlags.NoWrap;
		return format;
	}

	// Smooth gray text without grid fitting is the closest to how the website draws these faces.
	const TextRenderingHint Smooth = TextRenderingHint.AntiAlias;

	static Color Rgb(int color) { return Color.FromArgb(color >> 16 & 255, color >> 8 & 255, color & 255); }
	// Whole pixels, so every edge is sharp.
	static void Fill(Graphics g, int color, float x, float y, float w, float h) {
		float left = (float)Math.Round(x), top = (float)Math.Round(y);
		using (Brush brush = new SolidBrush(Rgb(color))) g.FillRectangle(brush, left, top, (float)Math.Round(x + w) - left, (float)Math.Round(y + h) - top);
	}
	static void Edge(Graphics g, int color, float x, float y, float w, float h) {
		Fill(g, color, x, y, w, 1);
		Fill(g, color, x, y + h - 1, w, 1);
		Fill(g, color, x, y, 1, h);
		Fill(g, color, x + w - 1, y, 1, h);
	}
	// A top-to-bottom gradient through evenly spaced colors.
	static void Shade(Graphics g, float x, float y, float w, float h, params int[] colors) {
		ColorBlend blend = new ColorBlend(colors.Length);
		for (int i = 0; i < colors.Length; i++) { blend.Colors[i] = Rgb(colors[i]); blend.Positions[i] = i / (colors.Length - 1f); }
		// One pixel more on each side keeps the brush from wrapping at the edges.
		using (LinearGradientBrush brush = new LinearGradientBrush(new RectangleF(x, y - 1, w, h + 2), Color.Black, Color.Black, 90f)) {
			brush.InterpolationColors = blend;
			g.FillRectangle(brush, x, y, w, h);
		}
	}
	static void Diamond(Graphics g, float cx, float cy, float r, int fill, int edge) {
		PointF[] points = { new PointF(cx, cy - r), new PointF(cx + r, cy), new PointF(cx, cy + r), new PointF(cx - r, cy) };
		g.SmoothingMode = SmoothingMode.AntiAlias;
		using (Brush brush = new SolidBrush(Rgb(fill))) g.FillPolygon(brush, points);
		using (Pen pen = new Pen(Rgb(edge), 1)) g.DrawPolygon(pen, points);
		g.SmoothingMode = SmoothingMode.None;
	}
	// The seal of the website: a ruby in a gold setting. r is half its size.
	static void Seal(Graphics g, float cx, float cy, float r) {
		Diamond(g, cx, cy, r * 0.9f, 0x291508, 0x8c632c);
		Diamond(g, cx, cy, r * 0.5f, 0x92130c, 0xecb957);
		Diamond(g, cx - r * 0.1f, cy - r * 0.1f, r * 0.2f, 0xd34522, 0xfb9e6c);
	}

	static float Ascent(Font font) { return font.Size * font.FontFamily.GetCellAscent(font.Style) / font.FontFamily.GetEmHeight(font.Style); }
	// The width of text. Tracking adds space after every character, as CSS letter-spacing does.
	static float Wide(Graphics g, string text, Font font, float track) {
		if (track == 0) return g.MeasureString(text, font, PointF.Empty, line).Width;
		float width = 0;
		foreach (char c in text) width += g.MeasureString(c.ToString(), font, PointF.Empty, line).Width + track;
		return width;
	}
	// Draws text with its baseline at y. It starts at x, or ends there when right is set.
	static void Say(Graphics g, string text, Font font, int color, float x, float y, float track, bool right) {
		if (right) x -= Wide(g, text, font, track);
		float top = y - Ascent(font);
		using (Brush brush = new SolidBrush(Rgb(color))) {
			if (track == 0) { g.DrawString(text, font, brush, x, top, line); return; }
			foreach (char c in text) {
				string one = c.ToString();
				g.DrawString(one, font, brush, x, top, line);
				x += g.MeasureString(one, font, PointF.Empty, line).Width + track;
			}
		}
	}
	// Shortens text with an ellipsis until it fits.
	static string Fit(Graphics g, string text, Font font, float width) {
		if (Wide(g, text, font, 0) <= width) return text;
		while (text.Length > 1 && Wide(g, text + "…", font, 0) > width) text = text.Substring(0, text.Length - 1);
		return text + "…";
	}
	static List<string> Wrap(Graphics g, string text, Font font, float width) {
		List<string> lines = new List<string>();
		string current = "";
		foreach (string word in text.Split(' ')) {
			string longer = current == "" ? word : current + " " + word;
			if (current != "" && Wide(g, longer, font, 0) > width) { lines.Add(current); current = word; }
			else current = longer;
		}
		lines.Add(current);
		return lines;
	}

	// Every number below is in pixels at a text height of 32, as measured on the approved design. k scales it.
	// A key cap as on the website. Returns its width.
	static float Key(Graphics g, float x, float y, float k, float track) {
		Font font = Face('k', 13 * k);
		float w = Wide(g, "F7", font, track) + 14 * k, h = 23 * k;
		// The border, and one pixel of shadow under it.
		Fill(g, 0x745328, x, y, w, h + 1);
		Fill(g, 0x0b0807, x + 1, y + 1, w - 2, h - 2);
		Say(g, "F7", font, 0xf8deac, x + 7 * k, y + 16.5f * k, track, false);
		return w;
	}
	// The primary button of the website: ruby glass in a gold line.
	public static void Ruby(Graphics g, float x, float y, float w, float h, float k, bool hot) {
		g.TextRenderingHint = Smooth;
		float ring = (float)Math.Max(1, Math.Round(2 * k)) + 1;
		Fill(g, 0xdab277, x, y, w, h);
		Fill(g, 0x3a0c08, x + 1, y + 1, w - 2, h - 2);
		Shade(g, x + ring, y + ring, w - 2 * ring, h - 2 * ring, hot ? 0xb72b20 : 0xa3241b, hot ? 0x7c1610 : 0x6c130e);
		Say(g, "SEARCH TRADE", Face('d', 13 * k), 0xfbeccc, x + 17 * k, y + 21.5f * k, 1.82f * k, false);
	}
	// The panel frame of the website, small: two lines, bright corners and a ruby stud in each.
	// The fill of a panel. A click window on the card shades like the card under it.
	public static void Backdrop(Graphics g, float x, float y, float w, float h) { Shade(g, x, y, w, h, 0x1c1612, 0x100e0c, 0x14110f); }
	// The filters of the trade search in two columns: the check box of the website, the name and the least value.
	public static void Checks(Graphics g, List<string[]> rows, float x, float y, float w, float k, int hot) {
		g.TextRenderingHint = Smooth;
		Font name = Face('s', 15 * k);
		for (int i = 0; i < rows.Count; i++) {
			bool on = rows[i][0] == "1";
			float left = x + i % 2 * (w / 2 + 9 * k), right = left + w / 2 - 9 * k, mid = y + (i / 2 + 0.5f) * 24 * k;
			Diamond(g, left + 7 * k, mid, 5.5f * k, on ? 0x92130c : 0x17100b, on ? 0xe7a155 : i == hot ? 0xdab277 : 0x956d3c);
			int color = on ? (i == hot ? 0xfbeccc : 0xf7e8cd) : (i == hot ? 0xb4a79a : 0x7d7166);
			Say(g, rows[i][2], name, color, right, mid + 5 * k, 0, true);
			Say(g, Fit(g, rows[i][1], name, right - Wide(g, rows[i][2], name, 0) - left - 28 * k), name, color, left + 20 * k, mid + 5 * k, 0, false);
		}
	}
	public static float ChecksHeight(int count, float k) { return (count + 1) / 2 * 24 * k; }
	// The filter under a point of the grid, or -1.
	public static int CheckAt(int count, int px, int py, float w, float k) {
		int at = (int)(py / (24 * k)) * 2 + (px < w / 2 ? 0 : 1);
		return px >= 0 && py >= 0 && at < count ? at : -1;
	}
	static void Frame(Graphics g, float x, float y, float w, float h, float k) {
		float inset = (float)Math.Round(4 * k), arm = (float)Math.Round(12 * k), thick = (float)Math.Max(1, Math.Round(2 * k));
		Backdrop(g, x, y, w, h);
		Edge(g, 0x9f733a, x, y, w, h);
		Edge(g, 0x503820, x + inset, y + inset, w - 2 * inset, h - 2 * inset);
		for (int corner = 0; corner < 4; corner++) {
			bool east = corner % 2 == 1, south = corner > 1;
			float cx = east ? x + w : x, cy = south ? y + h : y;
			Fill(g, 0xcd9e57, east ? cx - arm : cx, south ? cy - thick : cy, arm, thick);
			Fill(g, 0xcd9e57, east ? cx - thick : cx, south ? cy - arm : cy, thick, arm);
			Diamond(g, cx + (east ? -5.5f : 5.5f) * k, cy + (south ? -5.5f : 5.5f) * k, 3 * k, 0x69201a, 0xdac181);
		}
	}

	// A ledger mark: a dark strip with a gold bar on its left. Small marks sit beside reward rows at a text height of
	// 24. Wide marks sit at the cursor at a text height of 32.
	static Size Mark(Graphics g, Item it, float x, float y) {
		bool best = it.Tone == "best", wait = it.Tone == "wait", small = Small(it);
		float k = it.Size / (small ? 24f : 32f), h = (float)Math.Round((small ? 36 : 44) * k), bar = (float)Math.Max(1, Math.Round(3 * k));
		float at = (small ? 15 : 17) * k, lead = 0;
		Font font = Face(best ? 'd' : wait ? 'i' : 's', (wait ? 18 : 17) * k), heavy = Face('d', 22 * k);
		if (best) at += 22 * k;
		if (it.Lead != "") lead = Wide(g, it.Lead, heavy, 0) + 10 * k;
		float w = (float)Math.Ceiling(at + lead + Wide(g, it.Text, font, 0) + (small ? 12 : 14) * k);
		Fill(g, best ? 0x21160d : 0x0d0a08, x, y, w, h);
		Fill(g, best ? 0xf8deac : small && it.Tone == "dim" || wait ? 0x3b2d1f : 0x745328, x, y, bar, h);
		if (best) Seal(g, x + 22.5f * k, y + h / 2, 7.5f * k);
		if (it.Lead != "") Say(g, it.Lead, heavy, 0xf8deac, x + at, y + 28.5f * k, 0, false);
		Say(g, it.Text, font, best ? 0xf8deac : it.Tone == "dim" || wait ? 0xb4a79a : 0xf7e8cd, x + at + lead, y + (small ? best ? 23 : 22.5f : wait ? 27 : 26.5f) * k, 0, false);
		return new Size((int)w, (int)h);
	}
	static bool Small(Item it) { return !it.Card && it.Tone != "wide" && it.Tone != "wait"; }

	// Your item and the similar items under the suggested stats. As in a browser table, each column gets the width of
	// its content and a share of the space that is left. Returns the bottom.
	static float Table(Graphics g, Item it, float left, float right, float y, float k) {
		Font name = Face('s', 16 * k), head = Face('d', 10.5f * k), ask = Face('d', 15 * k);
		float track = 1.47f * k, gap = 10 * k, sum = 0;
		int stats = it.Head.Length, last = stats + 1;
		float[] wide = new float[last + 1], edge = new float[last + 1];
		wide[0] = Wide(g, "Yours", name, 0);
		wide[last] = Wide(g, "ASK", head, track);
		for (int c = 0; c < stats; c++) wide[c + 1] = Math.Max(Wide(g, it.Head[c].ToUpperInvariant(), head, track), Wide(g, it.Own[c], name, 0));
		foreach (string[] row in it.Rows) {
			wide[0] = Math.Max(wide[0], Wide(g, row[0], name, 0));
			for (int c = 1; c < last; c++) wide[c] = Math.Max(wide[c], Wide(g, row[c], name, 0));
			wide[last] = Math.Max(wide[last], Wide(g, row[last], ask, 0));
		}
		for (int c = 1; c <= last; c++) wide[c] += gap;
		foreach (float width in wide) sum += width;
		float spare = right - left - sum;
		// Too little room shortens the names.
		for (int c = 0; c <= last; c++) wide[c] += spare > 0 ? spare * wide[c] / sum : c == 0 ? spare : 0;
		for (int c = 0; c <= last; c++) edge[c] = (c == 0 ? left : edge[c - 1]) + wide[c];

		for (int c = 0; c < stats; c++) Say(g, it.Head[c].ToUpperInvariant(), head, 0xae936f, edge[c + 1], y + 13 * k, track, true);
		Say(g, "ASK", head, 0xae936f, edge[last], y + 13 * k, track, true);
		y += 20.5f * k;
		Say(g, "Yours", name, 0xb4a79a, left, y + 17 * k, 0, false);
		for (int c = 0; c < stats; c++) Say(g, it.Own[c], name, 0xb4a79a, edge[c + 1], y + 17 * k, 0, true);
		Fill(g, 0x2b2017, left, y + 28.1f * k, right - left, 1);
		y += 28.5f * k;
		for (int r = 0; r < it.Rows.Count; r++) {
			string[] row = it.Rows[r];
			// The first row sits a little lower, under the line.
			float rise = (r == 0 ? 19.5f : 17) * k;
			Say(g, Fit(g, row[0], name, wide[0]), name, 0xf7e8cd, left, y + rise, 0, false);
			for (int c = 1; c < last; c++) Say(g, row[c], name, 0xf7e8cd, edge[c], y + rise, 0, true);
			Say(g, row[last], ask, 0xf8deac, edge[last], y + rise + 0.5f * k, 0, true);
			y += (r == 0 ? 28.5f : 26) * k;
		}
		return y;
	}

	// The price card. A height of 0 only measures it. Returns its size.
	static Size Card(Graphics g, Item it, float x, float y, int height) {
		float k = it.Size / 32f, w = (float)Math.Round(392 * k), left = x + 22 * k, right = x + w - 22 * k, top = 47 * k;
		if (height > 0) Frame(g, x, y, w, height, k);
		float mark = left + Key(g, left, y + 16 * k, k, 2.24f * k) + 9 * k;
		Say(g, "VAALGLASS", Face('b', 14 * k), 0xf7e8cd, mark, y + 31.5f * k, 2.24f * k, false);
		if (it.Age != "") Say(g, it.Age, Face('s', 14 * k), 0xb4a79a, right, y + 31 * k, 0, true);
		if (it.Wait != null) {
			Say(g, it.Wait, Face('i', 18 * k), 0xb4a79a, left, y + top + 14 * k, 0, false);
			top += 28 * k;
		}
		if (it.Error != null) {
			Font font = Face('s', 18 * k);
			foreach (string row in Wrap(g, it.Error, font, right - left)) {
				Say(g, row, font, 0xffb0a7, left, y + top + 16 * k, 0, false);
				top += 22.5f * k;
			}
			top += 10 * k;
		}
		if (it.Price != null) {
			Font price = Face('d', 34 * k), source = Face('s', 15 * k);
			Say(g, it.Price, price, 0xf8deac, left, y + 75.5f * k, 0, false);
			// A long price leaves no room for its source.
			if (Wide(g, it.Price, price, 0) + Wide(g, it.Source, source, 0) + 12 * k <= right - left) Say(g, it.Source, source, 0xb4a79a, right, y + 75.5f * k, 0, true);
			// The browser draws this dashed line at half strength.
			using (Pen pen = new Pen(Rgb(0x36291c), 1)) {
				float rule = (float)Math.Round(y + 93 * k);
				pen.DashPattern = new float[] { 3, 2 };
				g.DrawLine(pen, left, rule, right, rule);
			}
			top = (it.Rows.Count > 0 ? Table(g, it, left, right, y + 98.4f * k, k) - y : 93.4f * k) + 11 * k;
		}
		if (it.Picks.Count > 0) {
			using (Pen pen = new Pen(Rgb(0x36291c), 1)) {
				float rule = (float)Math.Round(y + top - 3 * k);
				pen.DashPattern = new float[] { 3, 2 };
				g.DrawLine(pen, left, rule, right, rule);
			}
			Say(g, "SEARCH FOR AT LEAST", Face('d', 10.5f * k), 0xae936f, left, y + top + 15 * k, 1.47f * k, false);
			it.Grid = Rectangle.Round(new RectangleF(22 * k, top + 22 * k, right - left, ChecksHeight(it.Picks.Count, k)));
			Checks(g, it.Picks, x + it.Grid.X, y + it.Grid.Y, it.Grid.Width, k, -1);
			top = it.Grid.Bottom + 10 * k;
		}
		if (it.Trade) {
			float key = Wide(g, "F7", Face('k', 13 * k), 0) + 14 * k;
			it.Button = Rectangle.Round(new RectangleF(22 * k, top, Wide(g, "SEARCH TRADE", Face('d', 13 * k), 1.82f * k) + 34 * k, 36 * k));
			Ruby(g, x + it.Button.X, y + it.Button.Y, it.Button.Width, it.Button.Height, k, false);
			Key(g, right - key, y + top + 6.5f * k, k, 0);
			Say(g, "or press", Face('s', 15 * k), 0xb4a79a, right - key - 7 * k, y + top + 22 * k, 0, true);
			top += 36 * k;
		}
		return new Size((int)w, (int)Math.Round(top + 20 * k));
	}

	static string[] Rest(string[] fields) {
		string[] rest = new string[fields.Length - 1];
		Array.Copy(fields, 1, rest, 0, rest.Length);
		return rest;
	}
	// Each line holds fields between tabs. "m tone right top size text lead" is a ledger mark at screen pixels.
	// "c right top size age trade" opens a card, and the lines after it fill that card: "p price source", "h heads",
	// "o own values", "r name values ask", "f on name value" for a filter, "w waiting text" and "e error text".
	public void Present(string text) {
		items.Clear();
		Item card = null;
		foreach (string row in text.Split('\n')) {
			string[] f = row.Split('\t');
			if (f[0] == "m") items.Add(new Item { Tone = f[1], Right = int.Parse(f[2]), Top = int.Parse(f[3]), Size = Math.Max(10, int.Parse(f[4])), Text = f[5], Lead = f[6] });
			else if (f[0] == "c") items.Add(card = new Item { Card = true, Right = int.Parse(f[1]), Top = int.Parse(f[2]), Size = Math.Max(10, int.Parse(f[3])), Age = f[4], Trade = f[5] == "1" });
			else if (card == null) continue;
			else if (f[0] == "p") { card.Price = f[1]; card.Source = f[2]; }
			else if (f[0] == "h") card.Head = Rest(f);
			else if (f[0] == "o") card.Own = Rest(f);
			else if (f[0] == "r") card.Rows.Add(Rest(f));
			else if (f[0] == "w") card.Wait = f[1];
			else if (f[0] == "e") card.Error = f[1];
			else if (f[0] == "f") card.Picks.Add(Rest(f));
		}
		Rectangle bounds = Rectangle.Empty;
		using (Bitmap canvas = new Bitmap(1, 1))
		using (Graphics g = Graphics.FromImage(canvas)) {
			g.TextRenderingHint = Smooth;
			foreach (Item it in items) {
				Size size = it.Card ? Card(g, it, 0, 0, 0) : Mark(g, it, 0, 0);
				int x = it.Right - size.Width, y = it.Top + it.Size / 2 - size.Height / 2;
				if (!Small(it)) {
					// A popup at the cursor stays on its screen. With no room on the left it moves to the right of the cursor.
					Rectangle screen = Screen.FromPoint(new Point(it.Right, it.Top)).Bounds;
					if (x < screen.Left) x = it.Right + 2 * it.Size;
					y = Math.Max(screen.Top, Math.Min(it.Top - it.Size / 4, screen.Bottom - size.Height));
				}
				it.Box = new Rectangle(x, y, size.Width, size.Height);
				bounds = bounds.IsEmpty ? it.Box : Rectangle.Union(bounds, it.Box);
			}
		}
		foreach (Item it in items) it.Box.Offset(-bounds.X, -bounds.Y);
		SetBounds(bounds.X, bounds.Y, bounds.Width, bounds.Height);
		Invalidate();
		Show();
		Item chosen = items.Find(delegate(Item it) { return it.Picks.Count > 0; });
		if (chosen == null) picks.Hide();
		else {
			picks.Zoom = chosen.Size / 32f;
			picks.Rows = chosen.Picks;
			picks.Place = chosen.Grid;
			picks.Whole = chosen.Box.Size;
			picks.SetBounds(bounds.X + chosen.Box.X + chosen.Grid.X, bounds.Y + chosen.Box.Y + chosen.Grid.Y, chosen.Grid.Width, chosen.Grid.Height);
			picks.Invalidate();
			picks.Show();
		}
		Item button = items.Find(delegate(Item it) { return it.Trade; });
		if (button == null) { hit.Hide(); return; }
		hit.Zoom = button.Size / 32f;
		hit.SetBounds(bounds.X + button.Box.X + button.Button.X, bounds.Y + button.Box.Y + button.Button.Y, button.Button.Width, button.Button.Height);
		hit.Invalidate();
		hit.Show();
	}
	protected override void OnPaint(PaintEventArgs e) {
		e.Graphics.TextRenderingHint = Smooth;
		foreach (Item it in items) {
			if (it.Card) Card(e.Graphics, it, it.Box.X, it.Box.Y, it.Box.Height);
			else Mark(e.Graphics, it, it.Box.X, it.Box.Y);
		}
	}
}

public static class Native {
	[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
	[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
	[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
	[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
	[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
	[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
	[DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
	[DllImport("user32.dll")] public static extern IntPtr GetClipboardOwner();
	public struct Rect { public int Left, Top, Right, Bottom; }
}
'@
# Physical pixels, so the capture and the overlay match the game on a scaled display.
$null = [Native]::SetProcessDPIAware()
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -match '^IAsyncOperation.1$' } | Select-Object -First 1
function Wait-Operation($operation, [Type]$type) {
	$task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
	$task.Wait()
	$task.Result
}
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
$file = Join-Path $env:TEMP 'vaalglass-runeshape.bmp'

function Find-Game {
	$window = [Native]::GetForegroundWindow()
	$id = [uint32]0
	$null = [Native]::GetWindowThreadProcessId($window, [ref]$id)
	if ((Get-Process -Id $id).ProcessName -notlike 'PathOfExile*') { return }
	$script:game = $window
	$script:process = $id
	$rect = New-Object Native+Rect
	$null = [Native]::GetWindowRect($window, [ref]$rect)
	$rect
}

# One Ctrl+C copies the hovered item's text, as StashSage's own app does. The copied text replaces the clipboard, and
# the old clipboard is never read. Returns $false when the game copied nothing, so F7 reads the Runeshape panel.
function Read-Item($rect) {
	$sequence = [Native]::GetClipboardSequenceNumber()
	[Native]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)
	[Native]::keybd_event(0x43, 0, 0, [UIntPtr]::Zero)
	[Native]::keybd_event(0x43, 0, 2, [UIntPtr]::Zero)
	[Native]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero)
	for ($i = 0; $i -lt 12 -and [Native]::GetClipboardSequenceNumber() -eq $sequence; $i++) { Start-Sleep -Milliseconds 25 }
	if ([Native]::GetClipboardSequenceNumber() -eq $sequence) { return $false }
	# The game writes the clipboard in several steps. Read once it stops changing.
	for ($i = 0; $i -lt 10; $i++) {
		$last = [Native]::GetClipboardSequenceNumber()
		Start-Sleep -Milliseconds 30
		if ([Native]::GetClipboardSequenceNumber() -eq $last) { break }
	}
	$cursor = [Windows.Forms.Cursor]::Position
	$found = @{ x = $cursor.X; y = $cursor.Y; size = [Math]::Max(12, [int](($rect.Bottom - $rect.Top) / 45)) }
	$owner = [uint32]0
	$null = [Native]::GetWindowThreadProcessId([Native]::GetClipboardOwner(), [ref]$owner)
	if ([Native]::GetForegroundWindow() -ne $script:game) { $found.skip = 'The game lost focus' }
	# PoE2 copies without an owner window, so only an update another program owns is refused.
	elseif ($owner -ne 0 -and $owner -ne $script:process) { $found.skip = 'Another program changed the clipboard' }
	else {
		$text = $null
		# The game can still hold the clipboard open for a moment.
		for ($i = 0; $i -lt 5 -and -not $text; $i++) { try { $text = [Windows.Forms.Clipboard]::GetText() } catch { Start-Sleep -Milliseconds 20 } }
		if ($text -match '(?m)^(Rarity: Rare|Item Class: Waystones?)\r?$') { $found.item = $text } else { $found.skip = 'F7 checks rares and Waystones' }
	}
	[Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject $found))
	$true
}

function Read-Window($rect) {
	$width = $rect.Right - $rect.Left
	$height = $rect.Bottom - $rect.Top
	$bitmap = New-Object Drawing.Bitmap $width, $height
	$graphics = [Drawing.Graphics]::FromImage($bitmap)
	$graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bitmap.Size)
	$graphics.Dispose()
	# Windows OCR refuses larger images.
	$scale = [Math]::Min(1, [Windows.Media.Ocr.OcrEngine]::MaxImageDimension / [Math]::Max($width, $height))
	if ($scale -lt 1) {
		$small = New-Object Drawing.Bitmap $bitmap, ([int]($width * $scale)), ([int]($height * $scale))
		$bitmap.Dispose()
		$bitmap = $small
	}
	$bitmap.Save($file, [Drawing.Imaging.ImageFormat]::Bmp)
	$bitmap.Dispose()
	$storage = Wait-Operation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($file)) ([Windows.Storage.StorageFile])
	$stream = Wait-Operation ($storage.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
	$decoder = Wait-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
	$image = Wait-Operation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
	$result = Wait-Operation ($engine.RecognizeAsync($image)) ([Windows.Media.Ocr.OcrResult])
	$image.Dispose()
	$stream.Dispose()
	$lines = @(foreach ($line in $result.Lines) {
		$box = @{ text = $line.Text; left = [double]::MaxValue; top = [double]::MaxValue; right = 0; bottom = 0 }
		foreach ($word in $line.Words) {
			$r = $word.BoundingRect
			$box.left = [Math]::Min($box.left, $r.X)
			$box.top = [Math]::Min($box.top, $r.Y)
			$box.right = [Math]::Max($box.right, $r.X + $r.Width)
			$box.bottom = [Math]::Max($box.bottom, $r.Y + $r.Height)
		}
		$box
	})
	$scan = @{ left = $rect.Left; top = $rect.Top; width = $width; height = $height; scale = $scale; lines = $lines }
	[Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 3 -InputObject $scan))
}

$overlay = New-Object Overlay
# The command that started this script made $reader. The next input line holds the two font files.
try {
	$fonts = $reader.ReadLine().Split(' ')
	[Overlay]::UseFonts([Convert]::FromBase64String($fonts[0]), [Convert]::FromBase64String($fonts[1]))
} catch {
	# The popups then use Palatino Linotype.
	[Console]::Error.WriteLine("Could not load the popup fonts: $_")
}
$script:next = $reader.ReadLineAsync()
$script:down = $false
$script:card = $false
$script:game = [IntPtr]::Zero
# Price checks copy items only after the player turns them on in the tray menu.
$script:copy = $false
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 50
$timer.Add_Tick({
	# Sleeps and clipboard reads pump messages, so a tick can start inside another. Only the outer tick runs.
	if ($script:busy) { return }
	$script:busy = $true
	try {
		while ($script:next.IsCompleted) {
			$text = $script:next.Result
			# The helper closed stdin, so it has exited.
			if ($null -eq $text) { [Windows.Forms.Application]::Exit(); return }
			$message = ConvertFrom-Json $text
			if ($null -ne $message.copy) { $script:copy = $message.copy }
			elseif ($message.tags) {
				# A card starts with a "c" line. Every other popup is a ledger mark.
				$script:card = $message.tags.StartsWith('c')
				$overlay.Present($message.tags)
			}
			else { $overlay.Hide() }
			$script:next = $reader.ReadLineAsync()
		}
		if ($overlay.TakeClick()) { [Console]::Out.WriteLine('trade') }
		$toggled = $overlay.TakeToggle()
		if ($toggled -ge 0) { [Console]::Out.WriteLine("toggle $toggled") }
		# The high bit is set while F7 is down.
		$pressed = [Native]::GetAsyncKeyState(0x76) -lt 0
		$fresh = $pressed -and -not $script:down
		$script:down = $pressed
		if ($overlay.Visible -and (([Native]::GetAsyncKeyState(0x1B) -lt 0) -or ([Native]::GetForegroundWindow() -ne $script:game))) {
			# Esc or another window hides the popups. Esc also closes the game panel.
			$overlay.Hide()
			[Console]::Out.WriteLine('hidden')
		} elseif ($fresh) {
			$rect = Find-Game
			# F7 on an item checks it, also while a card shows: the helper opens trade for a second F7 on the same item.
			# With other popups, or with no item under the cursor, F7 hides them. With none, it reads the Runeshape panel.
			$marks = $overlay.Visible -and -not $script:card
			if ($rect -and $script:copy -and -not $marks -and (Read-Item $rect)) { }
			elseif ($overlay.Visible) {
				$overlay.Hide()
				[Console]::Out.WriteLine('hidden')
			} elseif ($rect) { Read-Window $rect }
		}
	} catch {
		[Console]::Error.WriteLine($_)
	} finally {
		$script:busy = $false
	}
})
$timer.Start()
[Windows.Forms.Application]::Run()
`

let market: { at: number; league: string; prices: Map<string, number> } | undefined
let types: Promise<Map<string, string>> | undefined
let stats: Promise<Stat[]> | undefined
const resume: Record<string, number> = {}
let queue: Promise<unknown> = Promise.resolve()

/** Prices per unit in exalted orbs, keyed by lowercase name. */
async function ninja(query: Query) {
	if (market && Date.now() - market.at < 15 * 60_000) return market
	const results = await Promise.all(
		CATEGORIES.map(category => query<Prices>('companion.prices', { category, currency: 'exalted' }))
	)
	const prices = new Map(
		results.flatMap(result => result.prices.map(price => [price.name.toLowerCase(), price.value]))
	)
	market = { at: Date.now(), league: results[0].league, prices }
	return market
}

// One request at a time within half of each limit GGG sends back. The player's own trade searches share this IP's limits
// and keep the other half. Going over locks the whole IP out of trade for minutes.
function trade<T>(policy: string, path: string, userAgent: string, body?: object) {
	const run = queue.then(async () => {
		const wait = (resume[policy] ?? 0) - Date.now()
		// A longer wait would update the overlay after the player has chosen.
		if (wait > 15_000) throw new Error(`The trade ${policy} limit applies for ${Math.ceil(wait / 1000)} s`)
		if (wait > 0) await sleep(wait)
		const response = await fetch(`${TRADE}/${path}`, {
			method: body ? 'POST' : 'GET',
			headers: { 'User-Agent': userAgent, 'Content-Type': 'application/json' },
			body: body && JSON.stringify(body),
			signal: AbortSignal.timeout(15_000)
		})
		// Rules read max:period:penalty, and their state reads hits:period:penalty left, in seconds.
		const rules = response.headers.get('X-Rate-Limit-Ip')?.split(',') ?? []
		const state = response.headers.get('X-Rate-Limit-Ip-State')?.split(',') ?? []
		let pause = Number(response.headers.get('Retry-After') ?? 0)
		rules.forEach((rule, index) => {
			const [max, period] = rule.split(':').map(Number)
			const [hits = 0, , penalty = 0] = (state[index] ?? '').split(':').map(Number)
			pause = Math.max(pause, penalty, hits >= Math.floor(max / 2) ? period : 0)
		})
		if (pause > 0) resume[policy] = Date.now() + pause * 1000
		if (!response.ok) throw new Error(`The trade ${policy} answered ${response.status}`)
		return (await response.json()) as T
	})
	queue = run.catch(() => undefined)
	return run
}

/** Exact trade base types, keyed by lowercase name. */
function tradeTypes(userAgent: string) {
	types ??= trade<{ result: { entries: { type: string }[] }[] }>('data', 'data/items', userAgent).then(data => {
		return new Map(data.result.flatMap(group => group.entries.map(entry => [entry.type.toLowerCase(), entry.type])))
	})
	types.catch(() => {
		types = undefined
	})
	return types
}

/** The trade site's explicit stats: the ID and text of each modifier that a search can filter on. */
function tradeStats(userAgent: string) {
	stats ??= trade<{ result: { id: string; entries: Stat[] }[] }>('data', 'data/stats', userAgent).then(
		data => data.result.find(group => group.id === 'explicit')?.entries ?? []
	)
	stats.catch(() => {
		stats = undefined
	})
	return stats
}

/**
 * The lower quartile of the ten cheapest online listings, in exalted orbs. Runic gems have thin markets, so unsold listings
 * sit far above what a gem sells for. In a full market the quartile still skips a bait listing or two.
 * Null when no listing has a price, undefined when the trade site has no such item.
 */
async function tradeValue(league: string, name: string, rates: Record<string, number | undefined>, userAgent: string) {
	const [, base = name, level] = /^(.*?)(?: \(Level (\d+)\))?$/.exec(name) ?? []
	const type = (await tradeTypes(userAgent)).get(base.toLowerCase())
	if (!type) return undefined
	const filters = level ? { misc_filters: { filters: { gem_level: { min: Number(level) } } } } : undefined
	const query = { query: { status: { option: 'online' }, type, filters }, sort: { price: 'asc' } }
	const search = await trade<{ id: string; result: string[] }>(
		'search',
		`search/poe2/${encodeURIComponent(league)}`,
		userAgent,
		query
	)
	if (!search.result.length) return null
	const ids = search.result.slice(0, 10).join(',')
	const fetched = await trade<{ result: Listing[] }>('fetch', `fetch/${ids}?query=${search.id}`, userAgent)
	const values = fetched.result
		.flatMap(item => {
			const price = item?.listing?.price
			const rate = price && rates[price.currency]
			return price && rate ? [price.amount * rate] : []
		})
		.sort((a, b) => a - b)
	return values.length ? values[Math.floor((values.length - 1) / 4)] : null
}

const short = (value: number) => String(Number(value.toPrecision(2)))
/** One line for the overlay: fields between tabs. White space inside a field becomes one space. */
const fields = (...values: (string | number)[]) => values.map(value => String(value).replace(/\s+/g, ' ')).join('\t')
/** A ledger mark that ends at `right`. The tones are '' for plain, 'best', 'dim', 'wide' and 'wait'. */
const mark = (tone: string, text: string, right: number, top: number, size: number, lead = '') =>
	fields('m', tone, right, top, size, text, lead)

/**
 * Returns a switch for the F7 reader. While it is on, the reader restarts a minute after it stops.
 * Off stops it, so the helper neither watches keys nor reads the screen. With prices on, F7 also copies a hovered item.
 * `browse` opens the trade search in the player's browser. `estimate` prices an item with StashSage's models on this PC.
 */
export function watchRuneshapes(
	query: Query,
	mutate: Query,
	log: (line: string) => void,
	userAgent: string,
	browse: (url: string) => void,
	estimate: (text: string, item: Item, league: string) => Promise<Estimate | undefined>
) {
	const agent = `${userAgent} (contact: https://github.com/hyldmo/vaalglass/issues)`
	let send: ((message: object) => void) | undefined
	let reader: ChildProcess | undefined
	let restart: NodeJS.Timeout | undefined
	let latest = 0
	let hide: NodeJS.Timeout | undefined
	let copy = false
	// The rare item whose card is on screen, with the filters of its trade search and the place of the card.
	let shown: { text: string; check: Check; filters: Filters; at: readonly [number, number, number] } | undefined
	// One trade search follows the last quick change of a filter.
	let again: NodeJS.Timeout | undefined
	// What the trade site listed for each rare item and set of filters this hour.
	const looked = new Map<string, { at: number; live: Live }>()

	/** Draws the popups of one F7 press unless a newer press replaced them, and hides them after a while. */
	function present(id: number, lines: string[], ms: number) {
		if (id !== latest) return
		send?.({ tags: lines.join('\n') })
		clearTimeout(hide)
		hide = setTimeout(() => {
			// Later updates for this press no longer show the overlay.
			latest++
			shown = undefined
			send?.({})
		}, ms)
	}

	/** Hides the card and opens the official trade site with the filters that are on. */
	async function search() {
		if (!shown) return
		const { check, filters } = shown
		shown = undefined
		latest++
		clearTimeout(hide)
		send?.({})
		const entries = await tradeStats(agent).catch(error => {
			log(`Could not load the trade stats: ${error}`)
			return []
		})
		const { url } = tradeLink(check, filters, tradeIds(entries, check.item.itemClass))
		if (url) browse(url)
	}

	/**
	 * How many items the trade site lists that are at least as good as this one under these filters, and the ten
	 * cheapest of them. A search that ran in the last hour sends GGG nothing.
	 */
	async function listed(text: string, item: Item, filters: Filters): Promise<Live> {
		const now = Date.now()
		for (const [key, entry] of looked) if (now - entry.at > 3_600_000) looked.delete(key)
		const key = `${text}\n${JSON.stringify(Object.entries(filters).filter(([, filter]) => filter.on))}`
		const seen = looked.get(key)
		if (seen) return seen.live
		const { league, prices } = await ninja(query)
		const ids = tradeIds(await tradeStats(agent), item.itemClass)
		const found = await trade<{ id: string; total: number; result: string[] }>(
			'search',
			`search/poe2/${encodeURIComponent(league)}`,
			agent,
			tradeLink({ league, item, listings: [] }, filters, ids).query
		)
		const fetched = found.result.length
			? await trade<{ result: (Offer | null)[] }>(
					'fetch',
					`fetch/${found.result.slice(0, 10).join(',')}?query=${found.id}`,
					agent
				)
			: { result: [] }
		const rates = {
			exalted: 1,
			...Object.fromEntries(Object.entries(CURRENCY).map(([code, name]) => [code, prices.get(name)]))
		}
		// The trade site sorts by its own rates, so the asks sort again at poe.ninja's. An ask without a rate goes last.
		const listings = fetched.result
			.flatMap(entry => (entry ? [offer(entry, rates, item.itemClass)] : []))
			.sort((a, b) => (a.price ?? Number.POSITIVE_INFINITY) - (b.price ?? Number.POSITIVE_INFINITY))
		if (found.total && !listings.length) throw new Error('The trade site sent no listings')
		const live = { league, total: found.total, listings }
		looked.set(key, { at: now, live })
		return live
	}

	/** Draws the card of the shown item. `source` replaces the text beside the price while a search runs. */
	function draw(id: number, source?: string) {
		if (!shown) return
		const { check, filters, at } = shown
		// The trade search needs the league, and a failed check can lack it.
		const trade = check.league !== ''
		const frame = (lines: string[], note = '') => [fields('c', ...at, note, trade ? 1 : 0), ...lines]
		if (check.error) return present(id, frame([fields('e', check.error)]), 30_000)
		const view = card(check, filters)
		const table = view.rows.length
			? [
					fields('h', ...view.columns),
					fields('o', ...view.own),
					...view.rows.map(row => fields('r', row.name, ...row.values, row.ask))
				]
			: []
		// One check box for each filter of the trade search.
		const boxes = trade
			? view.filters.map(filter => fields('f', filter.on ? 1 : 0, filter.label, filter.value))
			: []
		present(id, frame([fields('p', view.price, source ?? view.source), ...table, ...boxes], view.note), 30_000)
	}

	/**
	 * Turns one filter of the shown card on or off. The box changes at once. One trade search follows the last change,
	 * so quick clicks spend one search.
	 */
	function toggle(index: number) {
		if (!shown) return
		const key = card(shown.check, shown.filters).filters[index]?.key
		if (!key) return
		const filters = { ...shown.filters, [key]: { ...shown.filters[key], on: !shown.filters[key].on } }
		shown = { ...shown, filters }
		const id = latest
		draw(id, 'Searching…')
		clearTimeout(again)
		again = setTimeout(async () => {
			if (shown?.filters !== filters) return
			const live = await listed(shown.text, shown.check.item, filters).catch(error => {
				// The error never holds the item text.
				log(`Could not look an item up on trade: ${error}`)
				return undefined
			})
			// A later change or another item replaced this search.
			if (shown?.filters !== filters) return
			if (live) shown = { ...shown, check: { ...shown.check, total: live.total, listings: live.listings } }
			draw(id, live ? undefined : 'Trade search failed')
		}, 700)
	}

	/**
	 * Prices a copied rare item from the trade site's listings that are at least as good. When none is listed, or the
	 * lookup fails, StashSage's models on this PC price it. Without them the server asks StashSage. The Price page shows
	 * the full check.
	 */
	async function check(copied: Copied) {
		// A second F7 on the item whose card still shows opens its trade search.
		if (shown?.check.league && copied.item === shown.text) return search()
		const id = ++latest
		shown = undefined
		// Left of the cursor, so the popup stays clear of the game's tooltip.
		const at = [copied.x - copied.size, copied.y - copied.size * 2, copied.size] as const
		const stone = copied.item && waystoneTag(copied.item)
		if (stone) {
			const [tier, ...flags] = stone.split(' · ')
			const text = flags.length ? mark('wide', flags.join(' · '), ...at, tier) : mark('wide', stone, ...at)
			return present(id, [text], 15_000)
		}
		// Only one complete rare item leaves this PC.
		const item = copied.item ? readItem(copied.item) : null
		if (!(copied.item && item))
			return present(id, [mark('wait', copied.skip ?? 'F7 prices complete rare items only', ...at)], 3_000)
		const frame = (line: string) => [fields('c', ...at, '', 0), line]
		present(id, frame(fields('w', 'Checking price…')), 30_000)
		const live = await listed(copied.item, item, defaults({ item, listings: [] })).catch(error => {
			// The error never holds the item text.
			log(`Could not look an item up on trade: ${error}`)
			return undefined
		})
		const text = copied.item
		const model = live?.listings.length
			? undefined
			: await ninja(query)
					.then(({ league }) => estimate(text, item, league))
					.catch(error => {
						// The error never holds the item text.
						log(`Could not price an item with StashSage's models: ${error}`)
						return undefined
					})
		const result = await mutate<Check>('helper.checkItem', { text, live, model }).catch(error => {
			// The error never holds the item text.
			log(`Could not check an item price: ${error}`)
			return undefined
		})
		if (!result) return present(id, frame(fields('e', 'Price unavailable')), 30_000)
		// A roll that the trade site cannot filter gets no check box.
		const entries = await tradeStats(agent).catch(() => [])
		if (id !== latest) return
		const filters = carried(defaults(result), tradeIds(entries, item.itemClass))
		shown = { text: copied.item, check: result, filters, at }
		draw(id)
	}

	async function price(scan: Scan) {
		const id = ++latest
		shown = undefined
		const screen = (x: number, y: number) => [
			Math.round(scan.left + x / scan.scale),
			Math.round(scan.top + y / scan.scale)
		]
		const found = readRewards(
			scan.lines.map(box => ({ text: box.text, right: box.right / (scan.width * scan.scale), box }))
		)
		// One text height for every tag, in screen pixels. Names with descenders read taller.
		const heights = found.map(r => r.line.box.bottom - r.line.box.top).sort((a, b) => a - b)
		const size = Math.round(
			heights.length ? heights[Math.floor(heights.length / 2)] / scan.scale : scan.height / 45
		)
		/** A tag that ends just left of a reward's row text, so it scales with the game's interface. */
		const beside = (box: Line): [right: number, top: number] => {
			// OCR can split a row, as in "Skill:" and "Explosive Transmutation". Words this close belong to the row.
			const near = size * 1.5 * scan.scale
			let left = box.left
			for (;;) {
				const word = scan.lines.find(
					other =>
						other.right < left &&
						other.right > left - near &&
						other.bottom > box.top &&
						other.top < box.bottom
				)
				if (!word) break
				left = word.left
			}
			const [x, y] = screen(left, box.top)
			return [x - Math.round(size * 0.6), y]
		}
		const show = (lines: string[]) => present(id, lines, found.length ? 30_000 : 3_000)
		if (!found.length) {
			const right = Math.round(scan.left + scan.width / 2 + size * 7)
			return show([mark('wait', 'No runeshape rewards found', right, Math.round(scan.top + size * 4), size)])
		}

		const prices = await ninja(query).catch(error => {
			log(`Could not load prices: ${error}`)
			return undefined
		})
		const divine = prices?.prices.get('divine orb') ?? Number.POSITIVE_INFINITY
		const rates = { exalted: 1, divine: prices?.prices.get('divine orb'), chaos: prices?.prices.get('chaos orb') }
		const rows = found.map(({ name, quantity, line }) => {
			const each = prices?.prices.get(name.toLowerCase())
			return {
				name,
				at: beside(line.box),
				quantity,
				total: each === undefined ? undefined : each * quantity,
				pending: prices !== undefined && each === undefined
			}
		})
		const render = () => {
			const best = Math.max(0, ...rows.map(row => row.total ?? 0))
			show(
				rows.map(row => {
					if (row.pending) return mark('dim', '…', ...row.at, size)
					if (row.total === undefined) return mark('dim', '?', ...row.at, size)
					const value = row.total >= divine ? `${short(row.total / divine)} div` : `${short(row.total)} ex`
					return mark(row.total === best && best > 0 ? 'best' : '', value, ...row.at, size)
				})
			)
		}
		render()
		if (!prices) return
		const { league } = prices
		const open = rows.filter(row => row.pending)
		const names = [...new Set(open.map(row => row.name))]
		const shared = await mutate<Record<string, number | null>>('companion.quotes', { league, names }).catch(
			error => {
				log(`Could not load shared trade prices: ${error}`)
				return {} as Record<string, number | null>
			}
		)
		const settle = (row: (typeof rows)[number], each: number | null | undefined) => {
			row.total = each == null ? undefined : each * row.quantity
			row.pending = false
		}
		for (const row of open) if (Object.hasOwn(shared, row.name)) settle(row, shared[row.name])
		render()
		const reports: { name: string; value: number | null }[] = []
		for (const row of open.filter(row => row.pending)) {
			const each = await tradeValue(league, row.name, rates, agent).catch(error => {
				log(`Could not price ${row.name} on trade: ${error}`)
				return undefined
			})
			if (each !== undefined) reports.push({ name: row.name, value: each })
			settle(row, each)
			render()
		}
		if (reports.length)
			await mutate('helper.reportQuotes', { league, quotes: reports }).catch(error =>
				log(`Could not share trade prices: ${error}`)
			)
	}

	function start() {
		const boot = Buffer.from(BOOT, 'utf16le').toString('base64')
		const child = spawn(
			'powershell.exe',
			['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', boot],
			{ windowsHide: true }
		)
		reader = child
		child.stdin.on('error', () => undefined)
		// The script first, then the two font files on one line.
		child.stdin.write(`${Buffer.from(SCRIPT).toString('base64')}\n${SEMIBOLD} ${BLACK}\n`)
		send = message => child.stdin.write(`${JSON.stringify(message)}\n`)
		send({ copy })
		createInterface({ input: child.stdout }).on('line', line => {
			if (line === 'trade') return search().catch(error => log(`Could not open the trade search: ${error}`))
			if (line.startsWith('toggle ')) return toggle(Number(line.slice(7)))
			if (line === 'hidden') {
				// The player hid the popups, so later prices for this scan stay hidden.
				latest++
				shown = undefined
				clearTimeout(hide)
				return
			}
			try {
				const read = JSON.parse(line) as Scan | Copied
				if ('x' in read) check(read).catch(error => log(`Could not show an item price: ${error}`))
				else price(read).catch(error => log(`Could not price runeshapes: ${error}`))
			} catch {
				log('Could not read the game panel.')
			}
		})
		createInterface({ input: child.stderr }).on('line', line => log(`Runeshape reader: ${line}`))
		child.on('error', error => log(`Could not start the runeshape reader: ${error.message}`))
		child.on('exit', code => {
			// A reader that the switch stopped, or one that a newer reader replaced.
			if (reader !== child) return
			send = undefined
			reader = undefined
			log(`The runeshape reader stopped with ${code}`)
			restart = setTimeout(start, 60_000)
		})
	}
	return (on: boolean, prices: boolean) => {
		clearTimeout(restart)
		copy = prices
		if (on && !reader) start()
		send?.({ copy })
		if (on || !reader) return
		reader.kill()
		reader = undefined
		send = undefined
		// Prices that arrive later must not show on the next reader.
		latest++
		shown = undefined
	}
}
