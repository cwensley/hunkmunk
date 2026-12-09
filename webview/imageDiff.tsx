import React, { useState } from 'react';
import type { DiffPreview, ImageVersion } from '../src/types';

function Image({ version, label, width, onWidth }: { version: ImageVersion | null; label: string; width?: string; onWidth?: (width: number) => void }) {
  const [loaded, setLoaded] = useState<{ src: string; dimensions?: string; failed?: boolean }>();
  if (!version) return <p className="empty">No image in this version.</p>;
  if ('notice' in version) return <p className="empty">{version.notice}</p>;
  const dimensions = loaded?.src === version.dataUrl ? loaded.dimensions : '';
  if (loaded?.src === version.dataUrl && loaded.failed) return <p className="empty">This image could not be displayed.</p>;
  return <>
    <img src={version.dataUrl} alt={label} style={width ? { width } : undefined} onError={() => setLoaded({ src: version.dataUrl, failed: true })} onLoad={event => {
      const image = event.currentTarget;
      setLoaded({ src: version.dataUrl, dimensions: `${image.naturalWidth} × ${image.naturalHeight}` });
      onWidth?.(image.naturalWidth);
    }} />
    <span className="image-details">{dimensions}{dimensions && ' · '}{(version.bytes / 1024).toFixed(1)} KiB</span>
  </>;
}

export function ImageDiff({ preview }: { preview: Extract<DiffPreview, { kind: 'image' }> }) {
  const [mode, setMode] = useState('side');
  const [opacity, setOpacity] = useState(50);
  const [actual, setActual] = useState(false);
  const [widths, setWidths] = useState({ before: 0, after: 0 });
  const maxWidth = Math.max(widths.before, widths.after);
  const overlayAvailable = preview.before && 'dataUrl' in preview.before && preview.after && 'dataUrl' in preview.after;
  const overlay = mode === 'overlay' && overlayAvailable;
  return <div className="image-diff">
    <div className="image-toolbar" role="group" aria-label="Image comparison controls">
      <button aria-pressed={!overlay} onClick={() => setMode('side')}>Side by side</button>
      <button aria-pressed={!!overlay} disabled={!overlayAvailable} onClick={() => setMode('overlay')}>Overlay</button>
      <button aria-pressed={actual} onClick={() => setActual(value => !value)}>{actual ? 'Fit image' : 'Actual size'}</button>
      {overlay && <label>After opacity <input type="range" min="0" max="100" value={opacity}
        onChange={event => setOpacity(Number(event.target.value))} /> {opacity}%</label>}
    </div>
    <div className={`image-comparison ${actual ? 'actual-size' : ''} ${overlay ? 'overlay' : ''}`}>
      {overlay ? <>
        <p className="image-overlay-label">Before + After</p>
        <div className="image-overlay-canvas" style={maxWidth ? { width: maxWidth } : undefined}>
          <div className="image-layer"><Image version={preview.before} label="Before" width={!actual && maxWidth ? `${widths.before / maxWidth * 100}%` : undefined} onWidth={width => setWidths(value => ({ ...value, before: width }))} /></div>
          <div className="image-layer image-after" style={{ opacity: opacity / 100 }}><Image version={preview.after} label="After" width={!actual && maxWidth ? `${widths.after / maxWidth * 100}%` : undefined} onWidth={width => setWidths(value => ({ ...value, after: width }))} /></div>
        </div>
      </> : <>
        {(['before', 'after'] as const).map(side => <figure key={side}>
          <figcaption>{side === 'before' ? 'Before' : 'After'}</figcaption>
          <div className="image-canvas"><Image version={preview[side]} label={side === 'before' ? 'Before' : 'After'} /></div>
        </figure>)}
      </>}
    </div>
  </div>;
}
