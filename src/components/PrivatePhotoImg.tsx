import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { getAuthHeader } from '../lib/firebase';

interface PrivatePhotoImgProps {
  src: string;
  alt: string;
  className?: string;
}

/**
 * Displays both public/sample/data-URL photos and authenticated private server photos
 * (`/api/photos/...`) with a clean fallback container if a photo cannot load.
 */
export function PrivatePhotoImg({ src, alt, className = '' }: PrivatePhotoImgProps) {
  const [resolvedSrc, setResolvedSrc] = useState<string>(() =>
    src.startsWith('/api/photos/') ? '' : src,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!src) {
      setFailed(true);
      return;
    }
    if (!src.startsWith('/api/photos/')) {
      setResolvedSrc(src);
      return;
    }

    let cancelled = false;
    let objectUrl = '';

    async function loadPrivate() {
      try {
        const headers = await getAuthHeader();
        const resp = await fetch(src, { headers });
        if (!resp.ok) throw new Error('Photo unavailable');
        const blob = await resp.blob();
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setResolvedSrc(objectUrl);
        }
      } catch {
        if (!cancelled) setFailed(true);
      }
    }

    void loadPrivate();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  if (failed || !resolvedSrc) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#F3F2EE] text-[#4B5563] ${className}`}
        role="img"
        aria-label={alt || 'Item photograph'}
      >
        <ImageOff className="h-7 w-7 opacity-60" aria-hidden="true" />
        <span className="mt-2 px-3 text-center text-sm">
          {failed ? 'Photo unavailable' : 'Loading photo…'}
        </span>
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
