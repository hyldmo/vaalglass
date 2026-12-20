// F7 in Path of Exile 2 copies a hovered rare item and shows its price check, or reads the Runeshape Combinations panel with
// Windows OCR and lists its rewards by value beside it.
// Exchange prices come from poe.ninja through the server. poe.ninja has no gem prices, so the server shares the trade
// prices that helpers found in the last hour. For the rest, this PC asks GGG's trade API, the way desktop trade tools do,
// and shares what it finds.
import { type ChildProcess, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Check, readItem, summary } from '../workers/src/companion/price.ts'
import { readRewards } from '../workers/src/companion/runeshape.ts'
import { waystoneTag } from '../workers/src/companion/waystones.ts'

type Line = { text: string; left: number; top: number; right: number; bottom: number }
/** The game window on screen, the OCR scale and the OCR lines in scaled image pixels. */
type Scan = { left: number; top: number; width: number; height: number; scale: number; lines: Line[] }
/** The text one Ctrl+C copied from a hovered rare item, or why F7 used none, with the cursor and a text height. */
type Copied = { item?: string; skip?: string; x: number; y: number; size: number }
type Query = <T>(procedure: string, input?: unknown) => Promise<T>
type Prices = { league: string; prices: { name: string; value: number }[] }
/** Text, kind ('best', 'dim' or ''), right edge and top in screen pixels. */
type Tag = [text: string, kind: string, right: number, top: number]
type Listing = { listing?: { price?: { amount: number; currency: string } } } | null

const TRADE = 'https://www.pathofexile.com/api/trade2'
// Every reward with a poe.ninja price is in one of these.
const CATEGORIES = ['Currency', 'Runes', 'Verisium', 'Expedition', 'UncutGems', 'Ritual']

// Watches F7 while Path of Exile 2 has focus. It prints a hovered rare item's text, or else the OCR lines of the window, as JSON.
// Each JSON line on stdin redraws the price tags, or hides them when it has none. It prints "hidden" when the player hides them.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
# Progress records would reach stderr as CLIXML.
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.Runtime.WindowsRuntime
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public class Overlay : Form {
	class Price { public string Text, Kind; public int Size; public Font Font; public Rectangle Box; }
	Price[] tags = new Price[0];
	public Overlay() {
		FormBorderStyle = FormBorderStyle.None;
		StartPosition = FormStartPosition.Manual;
		ShowInTaskbar = false;
		TopMost = true;
		// Pixels in this color are see-through, so only the tags cover the game.
		BackColor = TransparencyKey = Color.FromArgb(255, 0, 255);
		DoubleBuffered = true;
	}
	// The game keeps focus and every click: topmost, tool window, no activation, click-through.
	protected override bool ShowWithoutActivation { get { return true; } }
	protected override CreateParams CreateParams {
		get { CreateParams p = base.CreateParams; p.ExStyle |= 0x080000A8; return p; }
	}
	// Each line reads text, kind, right, top and text height in screen pixels: one tag left of one reward name.
	public void Present(string text) {
		foreach (Price old in tags) old.Font.Dispose();
		string[] lines = text.Split('\n');
		tags = new Price[lines.Length];
		Rectangle bounds = Rectangle.Empty;
		using (Graphics g = CreateGraphics())
			for (int i = 0; i < lines.Length; i++) {
				string[] f = lines[i].Split('\t');
				int size = Math.Max(10, int.Parse(f[4]));
				Price tag = new Price { Text = f[0], Kind = f[1], Size = size };
				tag.Font = new Font("Segoe UI Semibold", size * 0.8f, GraphicsUnit.Pixel);
				int width = (int)Math.Ceiling(g.MeasureString(tag.Text, tag.Font, PointF.Empty, StringFormat.GenericTypographic).Width);
				width += size + (tag.Kind == "best" ? size : 0);
				int height = size * 3 / 2;
				tag.Box = new Rectangle(int.Parse(f[2]) - width, int.Parse(f[3]) + size / 2 - height / 2, width, height);
				tags[i] = tag;
				bounds = i == 0 ? tag.Box : Rectangle.Union(bounds, tag.Box);
			}
		foreach (Price tag in tags) tag.Box.Offset(-bounds.X, -bounds.Y);
		SetBounds(bounds.X, bounds.Y, bounds.Width, bounds.Height);
		Invalidate();
		Show();
	}
	// The colors of the website: panel, outline, ink and muted text. The most valuable reward has a gold frame and diamond.
	protected override void OnPaint(PaintEventArgs e) {
		Graphics g = e.Graphics;
		g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
		using (StringFormat format = new StringFormat(StringFormat.GenericTypographic) { LineAlignment = StringAlignment.Center })
			foreach (Price tag in tags) {
				bool best = tag.Kind == "best";
				Color edge = best ? Color.FromArgb(218, 178, 119) : Color.FromArgb(88, 65, 43);
				Color ink = best ? Color.FromArgb(248, 222, 172) : tag.Kind == "dim" ? Color.FromArgb(180, 167, 154) : Color.FromArgb(247, 232, 205);
				int line = best ? Math.Max(2, tag.Size / 8) : 1;
				Rectangle box = tag.Box;
				using (Brush brush = new SolidBrush(Color.FromArgb(19, 15, 12))) g.FillRectangle(brush, box);
				using (Brush brush = new SolidBrush(edge)) {
					g.FillRectangle(brush, box.X, box.Y, box.Width, line);
					g.FillRectangle(brush, box.X, box.Bottom - line, box.Width, line);
					g.FillRectangle(brush, box.X, box.Y, line, box.Height);
					g.FillRectangle(brush, box.Right - line, box.Y, line, box.Height);
				}
				float x = box.X + tag.Size / 2f, middle = box.Y + box.Height / 2f;
				if (best) {
					float r = tag.Size * 0.28f, cx = x + r;
					g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
					using (Brush mark = new SolidBrush(edge))
						g.FillPolygon(mark, new[] { new PointF(cx, middle - r), new PointF(cx + r, middle), new PointF(cx, middle + r), new PointF(cx - r, middle) });
					g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.None;
					x += tag.Size;
				}
				using (Brush brush = new SolidBrush(ink)) g.DrawString(tag.Text, tag.Font, brush, new RectangleF(x, box.Y, box.Right - x, box.Height), format);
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
$reader = New-Object IO.StreamReader -ArgumentList ([Console]::OpenStandardInput()), ([Text.Encoding]::UTF8)
$script:next = $reader.ReadLineAsync()
$script:down = $false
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
			elseif ($message.tags) { $overlay.Present($message.tags) }
			else { $overlay.Hide() }
			$script:next = $reader.ReadLineAsync()
		}
		# The high bit is set while F7 is down.
		$pressed = [Native]::GetAsyncKeyState(0x76) -lt 0
		$fresh = $pressed -and -not $script:down
		$script:down = $pressed
		if ($overlay.Visible) {
			# F7 again, Esc or another window hides the tags. Esc also closes the game panel.
			if ($fresh -or ([Native]::GetAsyncKeyState(0x1B) -lt 0) -or ([Native]::GetForegroundWindow() -ne $script:game)) {
				$overlay.Hide()
				[Console]::Out.WriteLine('hidden')
			}
		} elseif ($fresh) {
			$rect = Find-Game
			if ($rect -and -not ($script:copy -and (Read-Item $rect))) { Read-Window $rect }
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

/**
 * Returns a switch for the F7 reader. While it is on, the reader restarts a minute after it stops.
 * Off stops it, so the helper neither watches keys nor reads the screen. With prices on, F7 also copies a hovered item.
 */
export function watchRuneshapes(query: Query, mutate: Query, log: (line: string) => void, userAgent: string) {
	const agent = `${userAgent} (contact: https://github.com/hyldmo/vaalglass/issues)`
	let send: ((message: object) => void) | undefined
	let reader: ChildProcess | undefined
	let restart: NodeJS.Timeout | undefined
	let latest = 0
	let hide: NodeJS.Timeout | undefined
	let copy = false

	/** Draws the tags of one F7 press unless a newer press replaced them, and hides them after a while. */
	function present(id: number, tags: Tag[], size: number, ms: number) {
		if (id !== latest) return
		send?.({ tags: tags.map(tag => [...tag, size].join('\t')).join('\n') })
		clearTimeout(hide)
		hide = setTimeout(() => {
			// Later updates for this press no longer show the overlay.
			latest++
			send?.({})
		}, ms)
	}

	/** Prices a copied rare item from the server's StashSage listings. The Price page shows the full check. */
	async function check(copied: Copied) {
		const id = ++latest
		// Left of the cursor, so the tag stays clear of the game's tooltip.
		const tag = (text: string, kind: string): Tag => [
			text,
			kind,
			copied.x - copied.size,
			copied.y - copied.size * 2
		]
		const stone = copied.item && waystoneTag(copied.item)
		if (stone) return present(id, [tag(stone, '')], copied.size, 15_000)
		// Only one complete rare item leaves this PC.
		if (!(copied.item && readItem(copied.item)))
			return present(id, [tag(copied.skip ?? 'F7 prices complete rare items only', 'dim')], copied.size, 3_000)
		present(id, [tag('Checking price…', 'dim')], copied.size, 30_000)
		const line = await mutate<Check>('helper.checkItem', { text: copied.item }).then(summary, error => {
			// The error never holds the item text.
			log(`Could not check an item price: ${error}`)
			return 'Price unavailable'
		})
		present(id, [tag(line, '')], copied.size, 30_000)
	}

	async function price(scan: Scan) {
		const id = ++latest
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
		const show = (tags: Tag[]) => present(id, tags, size, found.length ? 30_000 : 3_000)
		if (!found.length) {
			const right = Math.round(scan.left + scan.width / 2 + size * 7)
			return show([['No runeshape rewards found', 'dim', right, Math.round(scan.top + size * 4)]])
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
				rows.map((row): Tag => {
					if (row.pending) return ['…', 'dim', ...row.at]
					if (row.total === undefined) return ['?', 'dim', ...row.at]
					const value = row.total >= divine ? `${short(row.total / divine)} div` : `${short(row.total)} ex`
					return [value, row.total === best && best > 0 ? 'best' : '', ...row.at]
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
		// Windows caps a command line at 32,767 characters, so indentation and comment lines stay out of the encoded script.
		const script = Buffer.from(SCRIPT.replace(/^\s*#.*$|^\s+/gm, ''), 'utf16le').toString('base64')
		const child = spawn(
			'powershell.exe',
			['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', script],
			{ windowsHide: true }
		)
		reader = child
		child.stdin.on('error', () => undefined)
		send = message => child.stdin.write(`${JSON.stringify(message)}\n`)
		send({ copy })
		createInterface({ input: child.stdout }).on('line', line => {
			if (line === 'hidden') {
				// The player hid the tags, so later prices for this scan stay hidden.
				latest++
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
	}
}
