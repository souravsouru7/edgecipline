"use client";

// Elite: write your own mission (POST /missions/custom). The server checks
// every field again and allows up to 3 open custom missions. Below Elite: a
// one-line lock.

import { useState } from "react";
import { PenLine } from "lucide-react";
import { Button, Card, CardHeader, Field, Input, Select, Switch } from "@/features/shared/components/ui";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { useEntitlement } from "@/features/premium/hooks/useEntitlement";
import { useCreateCustomMission } from "@/features/missions/hooks/useMissions";
import { CUSTOM_TYPES, TARGET_BOUNDS, buildCustomMission, typeSpec } from "@/features/missions/utils/customMission.mjs";

export default function CustomMissionCard({ onCreated }) {
  const access = useEntitlement("missions", "custom");
  const create = useCreateCustomMission();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState(CUSTOM_TYPES[0].value);
  const [target, setTarget] = useState(10);
  const [threshold, setThreshold] = useState(1);
  const [streak, setStreak] = useState(true);
  const [errors, setErrors] = useState([]);

  if (access.loading) return null;
  if (!access.allowed) {
    return (
      <div style={{ marginTop: "var(--ec-s-4)" }}>
        <LockedFeature
          compact
          tierLabel={access.requiredTierLabel || "Elite"}
          title="Write your own missions"
          text="Set the habit, the target and the rule — Edgecipline tracks it for you."
        />
      </div>
    );
  }

  const spec = typeSpec(type);
  const [min, max] = TARGET_BOUNDS[spec.unit];

  const submit = (e) => {
    e.preventDefault();
    const built = buildCustomMission({ name, validationType: type, target, threshold, streak });
    setErrors(built.errors);
    if (!built.ok) return;
    create.mutate(built.body, {
      onSuccess: () => {
        setOpen(false);
        setName("");
        onCreated?.();
      },
    });
  };

  if (!open) {
    return (
      <Card style={{ marginTop: "var(--ec-s-4)" }}>
        <div className="ec-mission__cta">
          <span className="ec-mission__cta-icon" aria-hidden="true"><PenLine size={18} /></span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="ec-disc__row-title">Write your own mission</div>
            <div className="ec-disc__row-meta">Pick the habit and the target. Up to 3 open at a time.</div>
          </div>
          <Button variant="secondary" onClick={() => setOpen(true)}>New mission</Button>
        </div>
      </Card>
    );
  }

  const serverError = create.error?.data?.message;

  return (
    <Card style={{ marginTop: "var(--ec-s-4)" }}>
      <CardHeader title="New custom mission" />
      <form onSubmit={submit} style={{ display: "grid", gap: 14 }}>
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="e.g. Stops on every trade this month" />
        </Field>
        <Field label="Habit" required>
          <Select value={type} onChange={(e) => { setType(e.target.value); const s = typeSpec(e.target.value); if (s.param) setThreshold(s.param.default); }}>
            {CUSTOM_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </Select>
        </Field>
        {spec.param && (
          <Field label={spec.param.label} required>
            <Input type="number" min={spec.param.min} max={spec.param.max} step={spec.param.step} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          </Field>
        )}
        <Field label={`Target (${min}–${max} ${spec.unit})`} required>
          <Input type="number" min={min} max={max} step={1} value={target} onChange={(e) => setTarget(e.target.value)} />
        </Field>
        <Switch checked={streak} onChange={setStreak} label={`${spec.unit === "trades" ? "Trades" : "Days"} in a row (off: in total)`} />
        {(errors.length > 0 || serverError) && (
          <p className="ec-streak__err" role="alert">{errors[0] || serverError}</p>
        )}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="submit" loading={create.isPending}>Create mission</Button>
        </div>
      </form>
    </Card>
  );
}
