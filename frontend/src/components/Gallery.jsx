import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

// Public campaign gallery: responsive srcset (400/800/1600 WebP from the CDN), cover first.
export default function Gallery({ campaignId }) {
  const [images, setImages] = useState([]);
  const [active, setActive] = useState(0);

  useEffect(() => {
    let alive = true;
    api.get(`/campaigns/${campaignId}/images`).then((d) => alive && setImages(d.images)).catch(() => {});
    return () => { alive = false; };
  }, [campaignId]);

  if (images.length === 0) return null;
  const img = images[Math.min(active, images.length - 1)];
  const srcSet = (i) => `${i.srcset[400]} 400w, ${i.srcset[800]} 800w, ${i.srcset[1600]} 1600w`;

  return (
    <figure className="mb-6">
      <div className="overflow-hidden rounded-2xl border border-line bg-paper">
        <img
          src={img.srcset[800]}
          srcSet={srcSet(img)}
          sizes="(min-width: 1024px) 720px, 100vw"
          alt={img.alt_text || 'Campaign photo'}
          className="aspect-[16/10] w-full object-cover"
        />
      </div>
      {img.alt_text && <figcaption className="mt-2 text-sm text-muted">{img.alt_text}</figcaption>}
      {images.length > 1 && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {images.map((i, idx) => (
            <button
              key={i.id}
              onClick={() => setActive(idx)}
              aria-label={`Show photo ${idx + 1}`}
              className={`h-16 w-24 shrink-0 overflow-hidden rounded-lg border-2 ${idx === active ? 'border-brand' : 'border-transparent opacity-80 hover:opacity-100'}`}
            >
              <img src={i.srcset[400]} alt="" className="h-full w-full object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </figure>
  );
}
