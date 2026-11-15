interface Props {
  on: boolean;
  onToggle: () => void;
  /** The accessible name when no visible title is wired up with `labelledBy`. */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  disabled?: boolean;
}

/** The on/off switch used on Settings and in the quest editor. */
export default function Switch({ on, onToggle, label, labelledBy, describedBy, disabled }: Props) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} aria-labelledby={labelledBy} aria-describedby={describedBy} disabled={disabled} onClick={onToggle} style={{
      width: 44, height: 24, borderRadius: 12,
      background: on ? 'var(--c-accent-strong)' : 'var(--c-track)',
      border: `1.5px solid ${on ? 'var(--c-accent-border)' : 'var(--c-divider-flat)'}`,
      position: 'relative', cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1,
      transition: 'background-color var(--dur-base) ease, border-color var(--dur-base) ease', flexShrink: 0,
    }}>
      <div style={{
        width: 16, height: 16, borderRadius: '50%', position: 'absolute',
        top: 2, left: 2, transform: `translateX(${on ? 20 : 0}px)`,
        background: on ? 'var(--c-accent)' : 'var(--c-dim-flat)',
        boxShadow: on ? '0 0 8px var(--c-accent)' : 'none',
        transition: 'transform var(--dur-base) var(--ease-in-out), background-color var(--dur-base) ease',
      }} />
    </button>
  );
}
