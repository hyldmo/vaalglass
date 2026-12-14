// Windows rules, since that is where the game and PoB2 run. The studio and the helper both name files with it.
export function safeFilename(name: string, ext: string) {
	let base = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '-').replace(/[\s.]+$/, '')
	if (base.toLowerCase().endsWith(ext)) base = base.slice(0, -ext.length)
	base = base.replace(/^[\s.]+|[\s.]+$/g, '') || 'vaalglass'
	return `${/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base) ? '_' : ''}${base}${ext}`
}
