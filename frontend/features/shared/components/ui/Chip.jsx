"use client";

import "./chip.css";

const cx = (...parts) => parts.filter(Boolean).join(" ");

/**
 * A toggle chip: one tap to pick or unpick (mood, emotions, yes/no).
 * Renders a real <button> with aria-pressed. Put a group of chips inside
 * <ChipGroup label="…"> so screen readers hear what the choice is about.
 *
 *   <Chip pressed={sel} onClick={…} emoji="😌">Calm</Chip>
 */
export function Chip({ pressed = false, emoji = null, tone = "accent", className, children, ...rest }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cx("ec-chip", pressed && "is-on", tone !== "accent" && `ec-chip--${tone}`, className)}
      {...rest}
    >
      {emoji && <span className="ec-chip__emoji" aria-hidden="true">{emoji}</span>}
      <span>{children}</span>
    </button>
  );
}

export function ChipGroup({ label, className, children, ...rest }) {
  return (
    <div role="group" aria-label={label} className={cx("ec-chip-group", className)} {...rest}>
      {children}
    </div>
  );
}

export default Chip;
