"use client";

import "./onboarding.css";
import { Chip, ChipGroup } from "@/features/shared/components/ui";

// One question, a few answers, one tap each (experience, biggest pain).
export default function ChoiceStep({ label, options, value, onChange }) {
  return (
    <ChipGroup label={label} className="ec-onb-choices">
      {options.map((opt) => (
        <Chip key={opt.id} pressed={value === opt.id} onClick={() => onChange(opt.id)}>
          {opt.label}
        </Chip>
      ))}
    </ChipGroup>
  );
}
