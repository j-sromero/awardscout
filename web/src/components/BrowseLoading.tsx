import type { CSSProperties } from 'react';
import { Cloud, MapPin, Plane, Sparkles } from 'lucide-react';
import { ProgramIcon } from './ui.tsx';

export interface BrowseLoadingProps {
  completed: number;
  total?: number;
  programCode?: string;
  programName?: string;
  progressLabel: string;
  stopLabel?: string;
  onStop?: () => void;
}

export function BrowseLoading({
  completed,
  total,
  programCode,
  programName,
  progressLabel,
  stopLabel,
  onStop,
}: BrowseLoadingProps) {
  const indeterminate = total === undefined;
  const ratio = total && total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0;
  const pct = Math.round(ratio * 100);
  // Keep the plane inside the track bounds so it is visible at 0% and 100%.
  const planePos = 3 + ratio * 94;

  return (
    <div className={`browse-loading${indeterminate ? ' browse-loading-indeterminate' : ''}`} role="status" aria-live="polite">
      <div className="browse-sky" aria-hidden="true">
        <span className="browse-star browse-star-1"><Sparkles size={11} /></span>
        <span className="browse-star browse-star-2"><Sparkles size={9} /></span>
        <span className="browse-star browse-star-3"><Sparkles size={10} /></span>
        <Cloud className="browse-cloud browse-cloud-1" size={30} />
        <Cloud className="browse-cloud browse-cloud-2" size={22} />
        <Cloud className="browse-cloud browse-cloud-3" size={26} />

        <div className="browse-airway">
          <span className="browse-origin-dot" />
          <div className="browse-track">
            <div className="browse-contrail" style={{ width: `${planePos}%` }} />
            <div className="browse-plane-wrap" style={{ left: `${planePos}%` } as CSSProperties}>
              <span className="browse-jet-puff browse-jet-puff-1" />
              <span className="browse-jet-puff browse-jet-puff-2" />
              <Plane className="browse-plane" size={22} />
            </div>
          </div>
          <span className="browse-dest-beacon">
            <span className="browse-dest-ring" />
            <MapPin size={16} />
          </span>
        </div>
      </div>

      <div className="browse-loading-meta">
        <div className="browse-loading-status">
          <span className="browse-pulse-dot" aria-hidden="true" />
          <span className="browse-loading-count">{progressLabel}</span>
          {!indeterminate && <span className="browse-loading-pct mono">{pct}%</span>}
          {programName && (
            <span className="browse-program-pill" key={programCode || programName}>
              {programCode && <ProgramIcon code={programCode} />}
              <span>{programName}</span>
            </span>
          )}
        </div>
        {onStop && stopLabel && <button type="button" className="btn btn-sm" onClick={onStop}>
          {stopLabel}
        </button>}
      </div>
    </div>
  );
}
