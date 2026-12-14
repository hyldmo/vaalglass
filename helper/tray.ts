import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const ACTIONS = ['open', 'quit', 'panels on', 'panels off'] as const
type Action = (typeof ACTIONS)[number]

// Console.In reads synchronously in Windows PowerShell 5.1, so read standard input with a StreamReader instead.
// End of input means the helper is gone, so the icon goes too.
const SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$icon = New-Object Windows.Forms.NotifyIcon
$icon.Icon = [Drawing.Icon]::ExtractAssociatedIcon($env:VAALGLASS_EXE)
$icon.Text = 'Vaalglass Helper'
$menu = New-Object Windows.Forms.ContextMenuStrip
$title = $menu.Items.Add("Vaalglass Helper $env:VAALGLASS_VERSION")
$title.Enabled = $false
$status = $menu.Items.Add('Starting')
$status.Enabled = $false
$null = $menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
$open = $menu.Items.Add('Open Vaalglass')
$open.Font = New-Object Drawing.Font($open.Font, [Drawing.FontStyle]::Bold)
$open.add_Click({ [Console]::Out.WriteLine('open') })
$panels = New-Object Windows.Forms.ToolStripMenuItem 'In-game panels (F7)'
$panels.CheckOnClick = $true
$panels.Checked = $env:VAALGLASS_PANELS -eq 'on'
$panels.add_Click({ [Console]::Out.WriteLine($(if ($panels.Checked) { 'panels on' } else { 'panels off' })) })
$null = $menu.Items.Add($panels)
$menu.Items.Add('Quit').add_Click({ [Console]::Out.WriteLine('quit') })
$icon.ContextMenuStrip = $menu
$icon.add_DoubleClick({ [Console]::Out.WriteLine('open') })
$icon.Visible = $true
$reader = New-Object IO.StreamReader([Console]::OpenStandardInput(), (New-Object Text.UTF8Encoding $false))
$script:line = $reader.ReadLineAsync()
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 250
$timer.add_Tick({
	while ($script:line.IsCompleted) {
		$text = $script:line.Result
		if ($null -eq $text) {
			$icon.Visible = $false
			[Windows.Forms.Application]::Exit()
			return
		}
		$status.Text = $text
		$tip = "Vaalglass Helper: $text"
		$icon.Text = $tip.Substring(0, [Math]::Min(63, $tip.Length))
		$script:line = $reader.ReadLineAsync()
	}
})
$timer.Start()
[Windows.Forms.Application]::Run()
`

/**
 * Shows the helper in the Windows notification area. A hidden PowerShell child owns the icon, so the helper needs
 * no native module. Returns a function that sets the status line in the menu and the tooltip.
 * The In-game panels item starts checked when `panels` is true and reports each change.
 */
export function startTray(
	version: string,
	panels: boolean,
	onAction: (action: Action) => void,
	log: (line: string) => void
) {
	const child = spawn(
		'powershell.exe',
		[
			'-NoProfile',
			'-NonInteractive',
			'-STA',
			'-ExecutionPolicy',
			'Bypass',
			'-EncodedCommand',
			Buffer.from(SCRIPT, 'utf16le').toString('base64')
		],
		{
			windowsHide: true,
			env: {
				...process.env,
				VAALGLASS_EXE: process.execPath,
				VAALGLASS_VERSION: version,
				VAALGLASS_PANELS: panels ? 'on' : 'off'
			}
		}
	)
	let errors = ''
	child.stderr.setEncoding('utf8').on('data', chunk => {
		errors = (errors + chunk).slice(-1000)
	})
	child.on('error', error => log(`Could not show the tray icon: ${error.message}`))
	child.on('exit', code => code && log(`The tray icon stopped with ${code}: ${errors.trim()}`))
	// The tray can exit first. A write to its closed input must not stop the helper.
	child.stdin.on('error', () => undefined)
	createInterface({ input: child.stdout }).on('line', line => {
		const action = ACTIONS.find(name => name === line)
		if (action) onAction(action)
	})
	return (status: string) => {
		child.stdin.write(`${status}\n`)
	}
}
