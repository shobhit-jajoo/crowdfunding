import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2, ArrowLeft, ArrowRight, Loader2, Star } from 'lucide-react';
import { api } from '../lib/api.js';
import { Button } from './ui/primitives.jsx';

const MAX = 6;
const MAX_MB = 8;
const ACCEPT = 'image/jpeg,image/png,image/webp,image/avif';

// Owner-side image management for a draft/rejected campaign. The server is the authority on every rule
// (type, size, count, ownership, status); the checks here are only for quick feedback.
export default function ImageManager({ campaignId, editable }) {
  const [images, setImages] = useState(null);
  const [alt, setAlt] = useState('');
  const [state, setState] = useState({ busy: false, error: '' });
  const fileRef = useRef(null);

  useEffect(() => {
    api.get(`/campaigns/${campaignId}/images`).then((d) => setImages(d.images)).catch(() => setImages([]));
  }, [campaignId]);

  const run = async (fn) => {
    setState({ busy: true, error: '' });
    try { await fn(); setState({ busy: false, error: '' }); }
    catch (e) { setState({ busy: false, error: e.message }); }
  };

  function onPick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) return setState({ busy: false, error: `Images must be ${MAX_MB} MB or smaller` });
    run(async () => {
      const fd = new FormData();
      fd.append('alt_text', alt.trim());
      fd.append('image', file);
      const { image } = await api.upload(`/campaigns/${campaignId}/images`, fd);
      setImages((list) => [...list, image]);
      setAlt('');
    });
  }

  const remove = (id) => run(async () => {
    await api.del(`/campaigns/${campaignId}/images/${id}`);
    setImages((list) => list.filter((i) => i.id !== id));
  });

  const move = (idx, dir) => run(async () => {
    const order = images.map((i) => i.id);
    [order[idx], order[idx + dir]] = [order[idx + dir], order[idx]];
    const { images: next } = await api.patch(`/campaigns/${campaignId}/images`, { order });
    setImages(next);
  });

  if (images === null) return <p className="text-sm text-muted">Loading images…</p>;

  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-lg font-semibold">Photos</h2>
        <p className="text-sm text-muted">
          Real photos help supporters connect with your cause. The first photo is the cover. Up to {MAX} images,
          JPEG/PNG/WebP, {MAX_MB} MB each. Location data in photos is removed automatically.
        </p>
      </div>

      {images.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {images.map((img, i) => (
            <li key={img.id} className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="relative aspect-[4/3] bg-paper">
                <img src={img.srcset[400]} alt={img.alt_text || 'Campaign photo'} className="h-full w-full object-cover" loading="lazy" />
                {i === 0 && <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-ink/80 px-2 py-0.5 text-xs text-white"><Star size={11} /> Cover</span>}
              </div>
              {editable && (
                <div className="flex items-center justify-between px-2 py-1.5">
                  <div className="flex gap-1">
                    <IconBtn label="Move left" disabled={i === 0 || state.busy} onClick={() => move(i, -1)}><ArrowLeft size={15} /></IconBtn>
                    <IconBtn label="Move right" disabled={i === images.length - 1 || state.busy} onClick={() => move(i, 1)}><ArrowRight size={15} /></IconBtn>
                  </div>
                  <IconBtn label="Remove photo" disabled={state.busy} onClick={() => remove(img.id)}><Trash2 size={15} /></IconBtn>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {editable && images.length < MAX && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            value={alt}
            onChange={(e) => setAlt(e.target.value)}
            maxLength={200}
            placeholder="Describe the photo (for screen readers) — optional"
            className="h-10 flex-1 rounded-lg border border-line bg-paper px-3 text-sm outline-none focus:border-brand"
          />
          <input ref={fileRef} type="file" accept={ACCEPT} className="hidden" onChange={onPick} />
          <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={state.busy}>
            {state.busy ? <><Loader2 size={15} className="animate-spin" /> Uploading…</> : <><ImagePlus size={15} /> Add photo</>}
          </Button>
        </div>
      )}
      {!editable && <p className="text-xs text-muted">Photos are locked once a campaign is submitted for review.</p>}
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
    </section>
  );
}

function IconBtn({ label, children, ...rest }) {
  return (
    <button type="button" aria-label={label} title={label} className="grid h-8 w-8 place-items-center rounded-md text-ink-700 hover:bg-brand-50 disabled:opacity-40" {...rest}>
      {children}
    </button>
  );
}
