'use client';
import { useEffect, useRef, useState } from 'react';
import { Notice } from './ui';

async function decode(source: CanvasImageSource, width: number, height: number): Promise<string | undefined> {
  // Some browsers read QR codes themselves, and better than a script can.
  const Native = (globalThis as { BarcodeDetector?: new (o: object) => { detect(s: CanvasImageSource): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
  if (Native) {
    const found = await new Native({ formats: ['qr_code'] }).detect(source).catch(() => []);
    if (found[0]) return found[0].rawValue;
  }
  const { default: jsQR } = await import('jsqr');
  for (const scale of [1, 2, 0.5]) {
    const canvas = new OffscreenCanvas(width * scale, height * scale);
    const draw = canvas.getContext('2d')!;
    draw.drawImage(source, 0, 0, canvas.width, canvas.height);
    const found = jsQR(draw.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
    if (found) return found.data;
  }
  return undefined;
}

/** The text of a signed QR code: pasted, or read from a picture or camera. */
export function QrInput({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const [message, setMessage] = useState<string>();
  const [scanning, setScanning] = useState(false);
  const video = useRef<HTMLVideoElement>(null);

  const fromFile = async (file: File | undefined) => {
    if (!file) return;
    setMessage(undefined);
    try {
      const image = await createImageBitmap(file);
      const text = await decode(image, image.width, image.height);
      if (text) onChange(text); else setMessage('No QR code was found. Crop the picture to the code and try again.');
    } catch {
      setMessage('This file is not a picture. Use PNG or JPEG.');
    }
  };

  useEffect(() => {
    if (!scanning) return;
    let stream: MediaStream | undefined;
    let stopped = false;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } });
        const v = video.current;
        if (!v || stopped) return;
        v.srcObject = stream;
        await v.play();
        while (!stopped) {
          const text = v.videoWidth ? await decode(v, v.videoWidth, v.videoHeight) : undefined;
          if (text) { onChange(text); setScanning(false); break; }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        setMessage('The camera is not available. Paste the text or choose a picture.');
        setScanning(false);
      }
    })();
    return () => { stopped = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [scanning, onChange]);

  return (
    <div className="grid gap-3">
      <label className="field"><span>Text of the signed QR code</span>
        <textarea className="input" rows={6} spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} /></label>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        <label className="link flex min-h-11 cursor-pointer items-center focus-within:outline-3 focus-within:outline-taken">Read it from a picture
          <input type="file" accept="image/*" className="sr-only" onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
        <button type="button" className="link min-h-11" onClick={() => { setMessage(undefined); setScanning(!scanning); }}>{scanning ? 'Stop the camera' : 'Scan with the camera'}</button>
      </div>
      {scanning && <video ref={video} muted playsInline className="aspect-video w-full bg-night object-cover" aria-label="Camera view" />}
      {message && <Notice tone="bad">{message}</Notice>}
    </div>
  );
}
