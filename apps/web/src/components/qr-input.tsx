'use client';
import { useEffect, useRef, useState } from 'react';
import { NoReader, readQr } from '@/lib/qr';
import { Notice } from './ui';

/** The text of a signed QR code: pasted, or read from a picture or camera. */
export function QrInput({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const [message, setMessage] = useState<string>();
  const [scanning, setScanning] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  // The camera must not start again each time the page around it is drawn.
  const found = useRef(onChange);
  useEffect(() => {
    found.current = onChange;
  });

  const fromFile = async (file: File | undefined) => {
    if (!file) return;
    setMessage(undefined);
    const image = await createImageBitmap(file).catch(() => undefined);
    if (!image) return setMessage('This file is not a picture. Use PNG or JPEG.');
    try {
      const text = await readQr(image, image.width, image.height);
      if (text) onChange(text);
      else setMessage('No QR code was found. Crop the picture to the code and try again.');
    } catch {
      setMessage(new NoReader().message);
    } finally {
      image.close();
    }
  };

  useEffect(() => {
    if (!scanning) return;
    let stream: MediaStream | undefined;
    let stopped = false;
    const off = () => stream?.getTracks().forEach((t) => t.stop());
    const giveUp = (why: string) => {
      if (!stopped) {
        setMessage(why);
        setScanning(false);
      }
    };
    void (async () => {
      const v = video.current!;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1920 } },
        });
        // The visitor may have closed the camera while the browser was asking for permission.
        if (stopped) return off();
        v.srcObject = stream;
        await v.play();
      } catch {
        return giveUp('The camera is not available. Paste the text or choose a picture.');
      }
      try {
        while (!stopped) {
          const text = v.videoWidth ? await readQr(v, v.videoWidth, v.videoHeight) : undefined;
          if (stopped) return;
          if (text) {
            found.current(text);
            return setScanning(false);
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        giveUp(new NoReader().message);
      }
    })();
    return () => {
      stopped = true;
      off();
    };
  }, [scanning]);

  return (
    <div className="grid gap-3">
      <label className="field">
        <span>Text of the signed QR code</span>
        <textarea
          className="input"
          rows={6}
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\s/g, ''))}
        />
      </label>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        <label className="link flex min-h-11 cursor-pointer items-center focus-within:outline-3 focus-within:outline-taken">
          Read it from a picture
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              void fromFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        <button
          type="button"
          className="link min-h-11"
          onClick={() => {
            setMessage(undefined);
            setScanning(!scanning);
          }}
        >
          {scanning ? 'Stop the camera' : 'Scan with the camera'}
        </button>
      </div>
      {scanning && (
        <video
          ref={video}
          muted
          playsInline
          className="aspect-square w-full max-w-md bg-night object-cover"
          aria-label="Camera view"
        />
      )}
      {message && <Notice tone="bad">{message}</Notice>}
    </div>
  );
}
