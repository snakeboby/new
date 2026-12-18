import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

/** QR-код как картинка (data URL), генерируется локально в браузере */
export function QrImage({ text, size = 260 }: { text: string; size?: number }) {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    QRCode.toDataURL(text, {
      width: size,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0b0d12', light: '#ffffff' },
    })
      .then((u) => {
        if (alive) setUrl(u)
      })
      .catch(() => {
        if (alive) setUrl(null)
      })
    return () => {
      alive = false
    }
  }, [text, size])

  if (!url) return <div className="muted tiny">Генерация QR…</div>
  return <img src={url} alt="QR-код" width={size} height={size} />
}