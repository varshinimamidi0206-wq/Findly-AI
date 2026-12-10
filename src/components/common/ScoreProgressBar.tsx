interface ScoreProgressBarProps {
  label: string;
  value: number;
}

/**
 * Accessible weighted signal progress bar with tabular numeric percentage readout.
 */
export function ScoreProgressBar({ label, value }: ScoreProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div>
      <div className="flex items-center justify-between text-xs mb-1">
        <span className="text-slate-600">{label}</span>
        <span className="font-mono font-semibold tabular-nums text-slate-900">
          {clamped}%
        </span>
      </div>
      <div
        className="h-2 bg-slate-100 rounded-full overflow-hidden"
        role="progressbar"
        aria-label={label}
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="h-full bg-[#1E3A8A] rounded-full transition-all duration-300"
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}
