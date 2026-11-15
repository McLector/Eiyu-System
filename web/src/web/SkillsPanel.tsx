import { skillRow, skillsForList, skillSummary, type Skill } from '@eiyu/shared';

interface Props {
  skills: Skill[];
  /** The skills read has succeeded. Until then nothing may claim "no skills". */
  ready: boolean;
  error: string | null;
  onRetry: () => void;
}

/** The Skills tab in Status: every skill with its tier, level, bar and XP; paused ones are dimmed and tagged. */
export default function SkillsPanel({ skills, ready, error, onRetry }: Props) {
  if (!ready) {
    return error ? (
      <div className="status-query-error" role="alert">
        <span>Could not load skills.</span>
        <button type="button" className="btn-secondary" onClick={onRetry}>RETRY</button>
      </div>
    ) : (
      <p className="status-skills-note">Loading skills…</p>
    );
  }
  if (skills.length === 0) {
    return (
      <div className="status-skills-empty">
        <strong>No skills yet</strong>
        <p>Switch on Track as skill when you edit a daily quest, and it will show up here.</p>
      </div>
    );
  }
  return (
    <div>
      <div className="status-skills-summary">{skillSummary(skills).line}</div>
      <ul className="status-skill-list">
        {skillsForList(skills).map(skill => {
          const row = skillRow(skill);
          return (
            <li key={row.id} className={`status-skill${row.paused ? ' is-paused' : ''}`}>
              <div className="status-skill-head">
                <span className="status-skill-name" data-testid="skill-name" title={row.name}>{row.name}</span>
                {row.paused && <span className="status-skill-tag">Paused</span>}
                <strong>Lv.{row.level}</strong>
              </div>
              <div className="status-skill-meta">
                <span>{row.tierLabel}</span>
                <div className="status-skill-bar" role="progressbar" aria-label={`${row.name} XP progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(row.fraction * 100)}>
                  <div style={{ transform: `scaleX(${Math.min(1, Math.max(0, row.fraction))})` }} />
                </div>
                <small>{row.xpLabel}</small>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
