export function download(content: string, filename: string) {
	const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
	const link = document.createElement('a')
	link.href = url
	link.download = filename
	link.click()
	setTimeout(() => URL.revokeObjectURL(url), 1000)
}
